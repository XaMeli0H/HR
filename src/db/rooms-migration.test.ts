import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { migrate as runMigrations } from 'drizzle-orm/libsql/migrator';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type BaseDb } from './index';
import { migrate } from './migrate';

/*
 * Migration 0003 turns an installation without rooms into one with rooms. The database is
 * first built as it was before (migrations 0000-0002 only), filled the old way, and then
 * migrated: nothing may be lost, and the right people must end up in the right place.
 */

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'hr-migration-'));
  await cp(path.join(process.cwd(), 'drizzle'), dir, { recursive: true });
  const journalFile = path.join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalFile, 'utf8')) as { entries: { idx: number }[] };
  journal.entries = journal.entries.filter((entry) => entry.idx <= 2);
  await writeFile(journalFile, JSON.stringify(journal));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function oldDatabase(): Promise<BaseDb> {
  const db = createDb(':memory:');
  await runMigrations(db, { migrationsFolder: dir });
  return db;
}

const all = <T>(db: BaseDb, query: ReturnType<typeof sql>) => db.all<T>(query);

describe('migration to rooms', () => {
  it('moves everything an installation had into the first room; the earliest account becomes the host', async () => {
    const db = await oldDatabase();
    await db.run(sql`INSERT INTO users (id, login, name, passwordHash, createdAt) VALUES (1, 'owner', 'Owner', 'x', 1), (2, 'anna', 'Anna', 'x', 2)`);
    await db.run(sql`INSERT INTO sessions (id, userId, expiresAt) VALUES ('s1', 1, 9999999999999), ('s2', 2, 9999999999999)`);
    await db.run(sql`INSERT INTO settings (key, value) VALUES ('baseCurrency', 'EUR')`);
    await db.run(sql`INSERT INTO currencyRates (currency, rateMicro) VALUES ('MDL', 51000), ('USD', 920000)`);
    await db.run(sql`INSERT INTO employers (id, name, createdAt) VALUES (1, 'Fresh Market', 1)`);
    await db.run(sql`INSERT INTO vacancies (id, employerId, title) VALUES (1, 1, 'Seller')`);
    await db.run(sql`INSERT INTO candidates (id, firstName, lastName, country, responsibleUserId, createdAt, updatedAt) VALUES (1, 'Ram', 'Thapa', 'NP', 2, 1, 1)`);
    await db.run(sql`INSERT INTO stageHistory (candidateId, toStage, at, userId) VALUES (1, 'search', 1, 2)`);
    await db.run(sql`INSERT INTO placements (id, candidateId, vacancyId, salaryMinor, currency, commissionBps, agreedAt) VALUES (1, 1, 1, 900000, 'MDL', 1000, '2026-01-10')`);
    await db.run(sql`INSERT INTO commissionAccruals (placementId, period, baseMinor, commissionBps, amountMinor, currency, baseAmountMinor) VALUES (1, '2026-02', 900000, 1000, 90000, 'MDL', 90000)`);
    await db.run(sql`INSERT INTO expenses (id, candidateId, category, date, amountMinor, currency, baseAmountMinor, createdByUserId, createdAt) VALUES (1, 1, 'flight', '2026-01-05', 50000, 'EUR', 50000, 1, 1)`);
    await db.run(sql`INSERT INTO reimbursements (candidateId, payer, date, amountMinor, currency, baseAmountMinor, expenseId, createdByUserId, createdAt) VALUES (1, 'worker', '2026-02-05', 10000, 'EUR', 10000, 1, 1, 1)`);
    await db.run(sql`INSERT INTO documents (candidateId, type, fileName, storedPath, mimeType, sizeBytes, uploadedByUserId, createdAt) VALUES (1, 'passport', 'p.pdf', '1/x.pdf', 'application/pdf', 3, 2, 1)`);
    await db.run(sql`INSERT INTO deadlines (candidateId, title, dueDate, createdAt) VALUES (1, 'Call', '2026-03-01', 1)`);

    await migrate(db);

    expect(await all<{ id: number; name: string; demo: string | null }>(db, sql`SELECT id, name, demo FROM rooms`)).toEqual([
      { id: 1, name: 'Основная', demo: null },
    ]);
    for (const table of ['candidates', 'stageHistory', 'employers', 'vacancies', 'placements', 'commissionAccruals', 'expenses', 'reimbursements', 'documents', 'deadlines']) {
      const rows = await all<{ roomId: number }>(db, sql.raw(`SELECT roomId FROM "${table}"`));
      expect(rows, table).toEqual([{ roomId: 1 }]);
    }
    expect(await all(db, sql`SELECT login, roomId FROM users ORDER BY id`)).toEqual([
      { login: 'owner', roomId: null },
      { login: 'anna', roomId: 1 },
    ]);
    // Open sessions keep working: a host starts on the rooms page, an employee is in their room.
    expect(await all(db, sql`SELECT id, roomId FROM sessions ORDER BY id`)).toEqual([
      { id: 's1', roomId: null },
      { id: 's2', roomId: null },
    ]);
    expect(await all(db, sql`SELECT roomId, key, value FROM roomSettings`)).toEqual([{ roomId: 1, key: 'baseCurrency', value: 'EUR' }]);
    expect(await all(db, sql`SELECT roomId, currency, rateMicro FROM roomRates ORDER BY currency`)).toEqual([
      { roomId: 1, currency: 'MDL', rateMicro: 51000 },
      { roomId: 1, currency: 'USD', rateMicro: 920000 },
    ]);
  });

  it('makes the host of the earliest account that can still sign in', async () => {
    const db = await oldDatabase();
    await db.run(sql`INSERT INTO users (id, login, name, passwordHash, createdAt, disabledAt) VALUES (1, 'old', 'Old', 'x', 1, 5), (2, 'owner', 'Owner', 'x', 2, NULL), (3, 'anna', 'Anna', 'x', 3, NULL)`);
    await db.run(sql`INSERT INTO candidates (firstName, lastName, country, createdAt, updatedAt) VALUES ('Ram', 'Thapa', 'NP', 1, 1)`);

    await migrate(db);

    expect(await all(db, sql`SELECT login, roomId FROM users ORDER BY id`)).toEqual([
      { login: 'old', roomId: 1 },
      { login: 'owner', roomId: null },
      { login: 'anna', roomId: 1 },
    ]);
  });

  it('keeps the rates and base currency of an installation that had nothing else', async () => {
    const db = await oldDatabase();
    await db.run(sql`INSERT INTO users (id, login, name, passwordHash, createdAt) VALUES (1, 'owner', 'Owner', 'x', 1)`);
    await db.run(sql`INSERT INTO settings (key, value) VALUES ('baseCurrency', 'EUR')`);
    await db.run(sql`INSERT INTO currencyRates (currency, rateMicro) VALUES ('MDL', 51000)`);

    await migrate(db);

    expect(await all(db, sql`SELECT id, name, demo FROM rooms`)).toEqual([{ id: 1, name: 'Основная', demo: null }]);
    expect(await all(db, sql`SELECT login, roomId FROM users`)).toEqual([{ login: 'owner', roomId: null }]);
    expect(await all(db, sql`SELECT roomId, key, value FROM roomSettings`)).toEqual([{ roomId: 1, key: 'baseCurrency', value: 'EUR' }]);
    expect(await all(db, sql`SELECT roomId, currency FROM roomRates`)).toEqual([{ roomId: 1, currency: 'MDL' }]);
  });

  it('names the room of an installation loaded with the demo data so, and marks a broken load', async () => {
    for (const [state, expected] of [
      ['done', 'done'],
      ['started', 'started'],
    ] as const) {
      const db = await oldDatabase();
      await db.run(sql`INSERT INTO users (id, login, name, passwordHash, createdAt) VALUES (1, 'ruslan', 'Ruslan', 'x', 1)`);
      await db.run(sql`INSERT INTO settings (key, value) VALUES ('demoSeed', ${state})`);
      await db.run(sql`INSERT INTO candidates (firstName, lastName, country, createdAt, updatedAt) VALUES ('Ram', 'Thapa', 'NP', 1, 1)`);

      await migrate(db);

      expect(await all(db, sql`SELECT id, name, demo FROM rooms`), state).toEqual([{ id: 1, name: 'Демо', demo: expected }]);
    }
  });

  it('leaves a fresh installation (one account, no data) without rooms: the host creates them', async () => {
    const db = await oldDatabase();
    await db.run(sql`INSERT INTO users (id, login, name, passwordHash, createdAt) VALUES (1, 'ruslan', 'Ruslan', 'x', 1)`);

    await migrate(db);

    expect(await all(db, sql`SELECT id FROM rooms`)).toEqual([]);
    expect(await all(db, sql`SELECT login, roomId FROM users`)).toEqual([{ login: 'ruslan', roomId: null }]);
  });

  it('makes the first room for accounts alone, when there were several', async () => {
    const db = await oldDatabase();
    await db.run(sql`INSERT INTO users (id, login, name, passwordHash, createdAt) VALUES (5, 'owner', 'Owner', 'x', 1), (7, 'anna', 'Anna', 'x', 2)`);

    await migrate(db);

    expect(await all(db, sql`SELECT id, name FROM rooms`)).toEqual([{ id: 1, name: 'Основная' }]);
    expect(await all(db, sql`SELECT login, roomId FROM users ORDER BY id`)).toEqual([
      { login: 'owner', roomId: null },
      { login: 'anna', roomId: 1 },
    ]);
  });

  it('does nothing to an empty database but add the tables', async () => {
    const db = await oldDatabase();
    await migrate(db);
    expect(await all(db, sql`SELECT id FROM rooms`)).toEqual([]);
    await expect(migrate(db)).resolves.toBeUndefined();
  });
});
