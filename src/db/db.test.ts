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
      .values({ firstName: 'A', lastName: 'B', country: 'NP' })
      .returning();
    await expect(
      db.insert(stageHistory).values({
        candidateId: candidate.id,
        toStage: 'search',
        at: Date.now(),
        userId: 999,
      }),
    ).rejects.toThrow();
  });
});
