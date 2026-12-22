import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { migrate as runMigrations } from 'drizzle-orm/libsql/migrator';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pickPeople } from '@/features/settings/people';
import { listRoomPeople } from '@/features/settings/service';
import { authenticate } from '@/lib/auth';
import { createDb, inRoom, type BaseDb } from './index';
import { migrate } from './migrate';

/* Migration 0012 adds the team to the room «HR demo» of an installation that has one. */

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'hr-migration-'));
  await cp(path.join(process.cwd(), 'drizzle'), dir, { recursive: true });
  const journalFile = path.join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalFile, 'utf8')) as { entries: { idx: number }[] };
  journal.entries = journal.entries.filter((entry) => entry.idx <= 11);
  await writeFile(journalFile, JSON.stringify(journal));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function before(): Promise<BaseDb> {
  const db = createDb(':memory:');
  await runMigrations(db, { migrationsFolder: dir });
  await db.run(sql`INSERT INTO users (id, login, name, passwordHash, createdAt) VALUES (1, 'demo-admin', 'Host', 'x', 1)`);
  return db;
}

describe('migration 0012: the team', () => {
  it('offers the right people in both fields of a new vacancy, and nobody new can sign in', async () => {
    const db = await before();
    await db.run(sql`INSERT INTO rooms (id, name, createdAt) VALUES (1, 'Другая', 1), (2, 'HR demo', 1)`);
    await migrate(db);
    await migrate(db);

    const people = await listRoomPeople(inRoom(db, 2));
    const names = (duty: 'isSales' | 'isRecruiter') => pickPeople(people, duty).map((p) => p.name).sort();
    expect(names('isSales')).toEqual(['Александр Лунгу', 'Татьяна Чобану']);
    expect(names('isRecruiter')).toEqual(['Блановски Силуана', 'Писика Ралука', 'Татьяна Чобану']);
    expect((await listRoomPeople(inRoom(db, 1))).map((p) => p.name)).toEqual(['Host']);
    expect(people.every((p) => p.name === 'Host' || p.createdAt > 1_700_000_000_000)).toBe(true);
    expect(await authenticate(db, 'tatiana.chobanu', 'no-login')).toBeNull();
  });

  it('does not add twice someone entered by hand, only ticks the duties', async () => {
    const db = await before();
    await db.run(sql`INSERT INTO rooms (id, name, createdAt) VALUES (1, 'HR demo', 1)`);
    await db.run(sql`INSERT INTO users (login, name, passwordHash, createdAt, roomId) VALUES ('tania', 'Татьяна Чобану', 'x', 1, 1)`);
    await migrate(db);
    expect(await db.all(sql`SELECT login, isSales, isRecruiter FROM users WHERE name = 'Татьяна Чобану'`)).toEqual([
      { login: 'tania', isSales: 1, isRecruiter: 1 },
    ]);
    expect(await db.all(sql`SELECT id FROM users WHERE roomId = 1`)).toHaveLength(4);
  });

  it('adds nobody where there is no such room', async () => {
    const db = await before();
    await db.run(sql`INSERT INTO rooms (id, name, createdAt) VALUES (1, 'Основная', 1)`);
    await migrate(db);
    expect(await db.all(sql`SELECT id FROM users`)).toHaveLength(1);
  });
});
