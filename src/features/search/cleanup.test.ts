import { DrizzleQueryError, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseDb, Db } from '@/db';
import { searchDailySources, searchItems, searchMatches, searchRequests, searchSources, searchUsage } from '@/db/schema';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import { cleanupIfDue, cleanupSearch, keepSearchClean } from './cleanup';
import { DAY_MS } from './const';
import { setSearchSettings } from './settings';
import { utcDay } from './time';

const NOW = Date.UTC(2026, 11, 29, 12);
const MINUTE = 60_000;

let base: BaseDb;
let a: Db;
let b: Db;
let sourceA: number;
let requestA: number;
let serial = 0;

async function addSource(db: Db, title = 'Group'): Promise<number> {
  const [row] = await db
    .insert(searchSources)
    .values({ roomId: db.roomId, kind: 'manual', externalId: `s${++serial}`, title, createdAt: 0 })
    .returning({ id: searchSources.id });
  return row.id;
}

async function addRequest(db: Db): Promise<number> {
  const [row] = await db
    .insert(searchRequests)
    .values({
      roomId: db.roomId,
      kind: 'other',
      title: 't',
      text: 't',
      brief: { looking: 't', author: '', geography: '', languages: '', extract: [] },
      updatedAt: 1,
    })
    .returning({ id: searchRequests.id });
  return row.id;
}

type ItemInput = Partial<typeof searchItems.$inferInsert>;

function itemRow(db: Db, sourceId: number, over: ItemInput = {}): typeof searchItems.$inferInsert {
  return {
    roomId: db.roomId,
    sourceId,
    externalId: `i${++serial}`,
    text: 'an advert',
    receivedAt: 0,
    textHash: 'h',
    screenState: 'done',
    expiresAt: NOW - 1,
    ...over,
  };
}

async function item(db: Db, sourceId: number, over: ItemInput = {}): Promise<number> {
  const [row] = await db.insert(searchItems).values(itemRow(db, sourceId, over)).returning({ id: searchItems.id });
  return row.id;
}

async function match(
  db: Db,
  requestId: number,
  itemId: number,
  over: Partial<typeof searchMatches.$inferInsert> = {},
): Promise<number> {
  const [row] = await db
    .insert(searchMatches)
    .values({ roomId: db.roomId, requestId, itemId, reason: 'screen', state: 'done', expiresAt: NOW - 1, createdAt: 0, ...over })
    .returning({ id: searchMatches.id });
  return row.id;
}

const itemIds = async (db: Db) =>
  (await db.select({ id: searchItems.id }).from(searchItems).where(eq(searchItems.roomId, db.roomId)))
    .map((row) => row.id)
    .sort((x, y) => x - y);
const matchIds = async (db: Db) =>
  (await db.select({ id: searchMatches.id }).from(searchMatches).where(eq(searchMatches.roomId, db.roomId)))
    .map((row) => row.id)
    .sort((x, y) => x - y);
const counts = (db: Db) => db.select().from(searchDailySources).where(eq(searchDailySources.roomId, db.roomId));
const expiredOf = async (db: Db, sourceId: number) =>
  (await counts(db)).find((row) => row.sourceId === sourceId)?.expired ?? 0;

type Tx = Parameters<Parameters<BaseDb['transaction']>[0]>[0];

/** `base` with a look at every transaction before the work gets it. */
function watched(look: (tx: Tx) => void): BaseDb {
  const transaction: BaseDb['transaction'] = (work, config) =>
    base.transaction((tx) => {
      look(tx);
      return work(tx);
    }, config);
  return Object.assign(Object.create(base) as BaseDb, { transaction });
}

/* The time of the last run lives as long as the process; each test starts as a new one. */
const forgetLastRun = () => {
  delete (globalThis as { hrSearchCleanedAt?: number }).hrSearchCleanedAt;
};

beforeEach(async () => {
  forgetLastRun();
  base = await createBaseTestDb();
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
  sourceA = await addSource(a);
  requestA = await addRequest(a);
});

describe('cleanupSearch', () => {
  it('deletes an advert whose time is up with its repeats and keeps the others', async () => {
    const dead = await item(a, sourceA);
    await item(a, sourceA, { sameAsId: dead, text: null, expiresAt: NOW + DAY_MS });
    await item(a, sourceA, { expiresAt: NOW });
    const alive = await item(a, sourceA, { expiresAt: NOW + 1 });
    // A repeat is never deleted on its own, whatever its own time says.
    const repeat = await item(a, sourceA, { sameAsId: alive, text: null, expiresAt: NOW - DAY_MS });

    await cleanupSearch(base, NOW);

    expect(await itemIds(a)).toEqual([alive, repeat]);
  });

  it('counts as expired only the adverts nobody finished sorting', async () => {
    const cases = [
      { screen: 'waiting', pair: null, expired: 1 },
      { screen: 'taken', pair: null, expired: 1 },
      { screen: 'error', pair: null, expired: 1 },
      { screen: 'done', pair: 'waiting', expired: 1 },
      { screen: 'done', pair: 'error', expired: 1 },
      { screen: 'done', pair: null, expired: 0 },
      { screen: 'done', pair: 'done', expired: 0 },
    ] as const;
    const sources: number[] = [];
    for (const { screen, pair } of cases) {
      const source = await addSource(a);
      sources.push(source);
      const id = await item(a, source, { screenState: screen });
      if (pair) await match(a, requestA, id, { state: pair });
    }

    await cleanupSearch(base, NOW);

    expect(await itemIds(a)).toEqual([]);
    expect(await matchIds(a)).toEqual([]);
    const got: number[] = [];
    for (const source of sources) got.push(await expiredOf(a, source));
    expect(got).toEqual(cases.map((c) => c.expired));
  });

  it('adds to the day row of each room and source and leaves the other numbers', async () => {
    const other = await addSource(a, 'Other');
    const sourceB = await addSource(b);
    const day = utcDay(NOW);
    await a
      .insert(searchDailySources)
      .values({ roomId: a.roomId, day, sourceId: sourceA, received: 9, repeats: 2, dropped: 3, screenedOut: 4, expired: 1 });
    await item(a, sourceA, { screenState: 'waiting' });
    await item(a, sourceA, { screenState: 'waiting' });
    await item(a, other, { screenState: 'waiting' });
    await item(b, sourceB, { screenState: 'waiting' });

    await cleanupSearch(base, NOW);

    const rows = (await counts(a)).sort((x, y) => x.sourceId - y.sourceId);
    expect(rows).toEqual([
      { roomId: a.roomId, day, sourceId: sourceA, received: 9, repeats: 2, dropped: 3, screenedOut: 4, expired: 3 },
      { roomId: a.roomId, day, sourceId: other, received: 0, repeats: 0, dropped: 0, screenedOut: 0, expired: 1 },
    ]);
    expect(await counts(b)).toEqual([
      { roomId: b.roomId, day, sourceId: sourceB, received: 0, repeats: 0, dropped: 0, screenedOut: 0, expired: 1 },
    ]);
  });

  it('keeps an advert a finding holds, and drops only the pairs past their time', async () => {
    const second = await addRequest(a);
    const found = await item(a, sourceA);
    const repeat = await item(a, sourceA, { sameAsId: found, text: null });
    const live = await match(a, requestA, found, { expiresAt: NOW + 1 });
    await match(a, second, found, { expiresAt: NOW });
    const rated = await item(a, sourceA);
    const forever = await match(a, requestA, rated, { expiresAt: null, rating: 'good' });

    await cleanupSearch(base, NOW);

    expect(await itemIds(a)).toEqual([found, repeat, rated]);
    expect(await matchIds(a)).toEqual([live, forever]);
    expect(await counts(a)).toEqual([]);
  });

  it('deletes a pair past its time of an advert that stays, counting nothing', async () => {
    const id = await item(a, sourceA, { expiresAt: NOW + DAY_MS });
    await match(a, requestA, id, { state: 'waiting', expiresAt: NOW });

    await cleanupSearch(base, NOW);

    expect(await itemIds(a)).toEqual([id]);
    expect(await matchIds(a)).toEqual([]);
    expect(await counts(a)).toEqual([]);
  });

  it('is not stopped by a pair somebody holds right now', async () => {
    const id = await item(a, sourceA);
    await match(a, requestA, id, { state: 'taken', claimToken: 'x', claimUntil: NOW + MINUTE });

    await cleanupSearch(base, NOW);

    expect(await itemIds(a)).toEqual([]);
    expect(await expiredOf(a, sourceA)).toBe(1);
  });

  it('cleans a room whatever its switch says', async () => {
    await setSearchSettings(a, { enabled: false, monthlyLimitUsd: null });
    const sourceB = await addSource(b); // B has no settings at all
    await item(a, sourceA);
    await item(b, sourceB);

    await cleanupSearch(base, NOW);

    expect(await itemIds(a)).toEqual([]);
    expect(await itemIds(b)).toEqual([]);
  });

  it('takes more than one portion of adverts and of pairs in one call', async () => {
    const dead = Array.from({ length: 1201 }, () => itemRow(a, sourceA, { screenState: 'waiting' }));
    for (let i = 0; i < dead.length; i += 100) await a.insert(searchItems).values(dead.slice(i, i + 100));
    const kept = await a
      .insert(searchItems)
      .values(Array.from({ length: 501 }, () => itemRow(a, sourceA, { expiresAt: NOW + DAY_MS })))
      .returning({ id: searchItems.id });
    await a.insert(searchMatches).values(
      kept.map(({ id }) => ({
        roomId: a.roomId,
        requestId: requestA,
        itemId: id,
        reason: 'screen' as const,
        expiresAt: NOW - 1,
        createdAt: 0,
      })),
    );

    await cleanupSearch(base, NOW);

    expect(await itemIds(a)).toHaveLength(501);
    expect(await matchIds(a)).toEqual([]);
    expect(await expiredOf(a, sourceA)).toBe(1201);
  });

  it('writes the counts of a portion in one insert', async () => {
    const second = await addSource(a, 'Second');
    const sourceB = await addSource(b);
    await item(a, sourceA, { screenState: 'waiting' });
    await item(a, second, { screenState: 'waiting' });
    await item(a, second, { screenState: 'waiting' });
    await item(b, sourceB, { screenState: 'waiting' });
    const inserts: { mock: { calls: unknown[] } }[] = [];

    await cleanupSearch(
      watched((tx) => inserts.push(vi.spyOn(tx, 'insert'))),
      NOW,
    );

    expect(inserts.reduce((n, spy) => n + spy.mock.calls.length, 0)).toBe(1);
    expect(await expiredOf(a, sourceA)).toBe(1);
    expect(await expiredOf(a, second)).toBe(2);
    expect(await expiredOf(b, sourceB)).toBe(1);
  });

  it('counts nothing when a portion breaks off, and counts it once on the next run', async () => {
    const first = await item(a, sourceA, { screenState: 'waiting' });
    const second = await item(a, sourceA, { screenState: 'waiting' });
    const broken = watched((tx) => {
      vi.spyOn(tx, 'delete').mockImplementation(() => {
        throw new Error('cut off');
      });
    });

    await expect(cleanupSearch(broken, NOW)).rejects.toThrow('cut off');
    expect(await itemIds(a)).toEqual([first, second]);
    expect(await expiredOf(a, sourceA)).toBe(0);

    await cleanupSearch(base, NOW);
    expect(await itemIds(a)).toEqual([]);
    expect(await expiredOf(a, sourceA)).toBe(2);
  });

  it('lets other work run after the first portion', async () => {
    const dead = Array.from({ length: 1001 }, () => itemRow(a, sourceA));
    for (let i = 0; i < dead.length; i += 100) await a.insert(searchItems).values(dead.slice(i, i + 100));
    let begun = 0;
    let begunWhenOthersRan: number | undefined;
    const counting = watched(() => begun++);

    setImmediate(() => (begunWhenOthersRan = begun));
    await cleanupSearch(counting, NOW);

    expect(begunWhenOthersRan).toBe(1);
    expect(await itemIds(a)).toEqual([]);
  });

  it('leaves sources, requests and spending, and does nothing the second time', async () => {
    await a.insert(searchUsage).values({
      roomId: a.roomId,
      month: '2026-12',
      day: '2026-12-29',
      step: 'review',
      requestId: requestA,
      model: 'm',
      state: 'done',
      costMicroUsd: 5,
      createdAt: 0,
    });
    await item(a, sourceA, { screenState: 'waiting' });

    await cleanupSearch(base, NOW);
    const after = await counts(a);
    await cleanupSearch(base, NOW);

    expect(await counts(a)).toEqual(after);
    expect(await a.select().from(searchSources).where(eq(searchSources.roomId, a.roomId))).toHaveLength(1);
    expect(await a.select().from(searchRequests).where(eq(searchRequests.roomId, a.roomId))).toHaveLength(1);
    expect(await a.select().from(searchUsage).where(eq(searchUsage.roomId, a.roomId))).toHaveLength(1);
  });
});

describe('cleanupIfDue', () => {
  it('runs at most once in ten minutes', async () => {
    const start = NOW;
    await item(a, sourceA);
    await cleanupIfDue(base, start);
    expect(await itemIds(a)).toEqual([]);

    const later = await item(a, sourceA);
    await cleanupIfDue(base, start + 10 * MINUTE - 1);
    expect(await itemIds(a)).toEqual([later]);
    await cleanupIfDue(base, start + 10 * MINUTE);
    expect(await itemIds(a)).toEqual([]);
  });

  it('cleans once for two calls at the same time', async () => {
    await item(a, sourceA);
    // Calls, not begun transactions: the in-memory base turns a second one down before it begins.
    const transaction = vi.spyOn(base, 'transaction');

    await Promise.all([cleanupIfDue(base, NOW), cleanupIfDue(base, NOW)]);

    // One run over so little is two transactions: the adverts and the pairs.
    expect(transaction).toHaveBeenCalledTimes(2);
    transaction.mockRestore();
    expect(await itemIds(a)).toEqual([]);
  });

  it('keeps the time of the last run for the process, not for the copy of the module', async () => {
    await cleanupIfDue(base, NOW);
    const later = await item(a, sourceA);
    vi.resetModules();
    const copy = await import('./cleanup');
    expect(copy.cleanupIfDue).not.toBe(cleanupIfDue);

    await copy.cleanupIfDue(base, NOW + MINUTE);

    expect(await itemIds(a)).toEqual([later]);
  });

  it('logs a failure and does not throw it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = Object.assign(Object.create(base) as BaseDb, {
      transaction: () => Promise.reject(new Error('boom')),
    });

    await expect(cleanupIfDue(broken, NOW)).resolves.toBeUndefined();

    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('logs a failed query without its values', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const busy = new Error('database is locked');
    const broken = Object.assign(Object.create(base) as BaseDb, {
      transaction: () => Promise.reject(new DrizzleQueryError('delete from "searchItems"', ['069123456'], busy)),
    });

    await cleanupIfDue(broken, NOW);

    const said = { query: 'delete from "searchItems"', cause: busy };
    expect(error).toHaveBeenCalledExactlyOnceWith('search: cleanup failed', said);
    error.mockRestore();
  });
});

describe('keepSearchClean', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('cleans at once and again an hour later', async () => {
    const start = NOW;
    vi.useFakeTimers({ toFake: ['setInterval', 'Date'] });
    vi.setSystemTime(start);
    await item(a, sourceA);
    const transaction = vi.spyOn(base, 'transaction');
    // A run is two transactions. The database is not read while one is open: in memory
    // such a read is refused with TRANSACTION_ACTIVE.
    const finished = async (runs: number) => {
      while (transaction.mock.results.length < runs * 2) await new Promise((resolve) => setTimeout(resolve, 5));
      await transaction.mock.results[runs * 2 - 1].value;
    };

    keepSearchClean(base);
    await finished(1);
    expect(await itemIds(a)).toEqual([]);

    await item(a, sourceA);
    vi.advanceTimersByTime(60 * MINUTE);
    await finished(2);
    expect(await itemIds(a)).toEqual([]);
  });
});
