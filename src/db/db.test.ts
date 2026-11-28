import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createTestDb } from '@/test/db';
import { candidates, stageHistory, users } from './schema';
import { migrate } from './migrate';

describe('database', () => {
  it('applies migrations to an empty database and stores users', async () => {
    const db = await createTestDb();
    await db.insert(users).values({ login: 'anna', name: 'Anna', passwordHash: 'x' });

    const [row] = await db.select().from(users).where(eq(users.login, 'anna'));
    expect(row).toMatchObject({ id: 1, login: 'anna', name: 'Anna' });
    expect(typeof row.createdAt).toBe('number');
  });

  it('is idempotent when migrations run again', async () => {
    const db = await createTestDb();
    await expect(migrate(db)).resolves.toBeUndefined();
  });

  it('enforces foreign keys', async () => {
    const db = await createTestDb();
    const [{ foreign_keys }] = await db.all<{ foreign_keys: number }>(sql`PRAGMA foreign_keys`);
    expect(foreign_keys).toBe(1);

    const [candidate] = await db
      .insert(candidates)
      .values({ roomId: db.roomId, firstName: 'A', lastName: 'B', country: 'NP' })
      .returning();
    await expect(
      db.insert(stageHistory).values({
        roomId: db.roomId,
        candidateId: candidate.id,
        toStage: 'search',
        at: Date.now(),
        userId: 999,
      }),
    ).rejects.toThrow();
  });
});

describe('migration user_disabled', () => {
  it('applies on top of a database created by 0000 and keeps existing users', async () => {
    const fs = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const { createDb } = await import('./index');
    const { migrate: runMigrations } = await import('drizzle-orm/libsql/migrator');

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hr-migrate-'));
    try {
      // A migrations folder holding only the first migration, as an existing install had it.
      const only0000 = path.join(dir, 'drizzle');
      await fs.mkdir(path.join(only0000, 'meta'), { recursive: true });
      await fs.copyFile(path.join('drizzle', '0000_init.sql'), path.join(only0000, '0000_init.sql'));
      const journal = JSON.parse(await fs.readFile(path.join('drizzle', 'meta', '_journal.json'), 'utf8'));
      journal.entries = journal.entries.filter((e: { tag: string }) => e.tag === '0000_init');
      await fs.writeFile(path.join(only0000, 'meta', '_journal.json'), JSON.stringify(journal));

      const db = createDb(`file:${path.join(dir, 'x.db')}`);
      await runMigrations(db, { migrationsFolder: only0000 });
      await db.run(sql`INSERT INTO users (login, name, passwordHash, createdAt) VALUES ('old', 'Old', 'x', 1)`);

      await migrate(db);
      const [row] = await db.select().from(users).where(eq(users.login, 'old'));
      expect(row).toMatchObject({ login: 'old', disabledAt: null });
      await db.insert(users).values({ login: 'new', name: 'New', passwordHash: 'x' });
      const [fresh] = await db.select().from(users).where(eq(users.login, 'new'));
      expect(fresh.disabledAt).toBeNull();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('gives a fresh database a nullable disabledAt column', async () => {
    const db = await createTestDb();
    const cols = await db.all<{ name: string; notnull: number }>(sql`PRAGMA table_info(users)`);
    expect(cols.find((c) => c.name === 'disabledAt')).toMatchObject({ notnull: 0 });
  });
});

describe('migration employer_archived', () => {
  it('applies on top of a database created by 0000 and 0001 and keeps existing employers', async () => {
    const fs = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const { createDb } = await import('./index');
    const { migrate: runMigrations } = await import('drizzle-orm/libsql/migrator');
    const { employers } = await import('./schema');

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hr-migrate-'));
    try {
      const old = path.join(dir, 'drizzle');
      const tags = ['0000_init', '0001_user_disabled'];
      await fs.mkdir(path.join(old, 'meta'), { recursive: true });
      for (const tag of tags) await fs.copyFile(path.join('drizzle', `${tag}.sql`), path.join(old, `${tag}.sql`));
      const journal = JSON.parse(await fs.readFile(path.join('drizzle', 'meta', '_journal.json'), 'utf8'));
      journal.entries = journal.entries.filter((e: { tag: string }) => tags.includes(e.tag));
      await fs.writeFile(path.join(old, 'meta', '_journal.json'), JSON.stringify(journal));

      const db = createDb(`file:${path.join(dir, 'x.db')}`);
      await runMigrations(db, { migrationsFolder: old });
      await db.run(sql`INSERT INTO employers (name, createdAt) VALUES ('Old SRL', 1)`);

      await migrate(db);
      const [row] = await db.select().from(employers).where(eq(employers.name, 'Old SRL'));
      expect(row).toMatchObject({ name: 'Old SRL', archivedAt: null });
      const cols = await db.all<{ name: string; notnull: number }>(sql`PRAGMA table_info(employers)`);
      expect(cols.find((c) => c.name === 'archivedAt')).toMatchObject({ notnull: 0 });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
