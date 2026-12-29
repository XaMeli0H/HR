import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseDb, Db } from '@/db';
import {
  searchConditions,
  searchDailyRequests,
  searchDailySources,
  searchItems,
  searchMatches,
  searchRequests,
  searchSources,
  searchUsage,
  users,
} from '@/db/schema';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import { removeItem, removeRequest, wipeSearch } from './remove';
import { getSearchSettings, setSearchSettings } from './settings';

let base: BaseDb;
let a: Db;
let b: Db;
let serial = 0;

const HOST = { id: 999, isHost: true };

async function addUser(db: Db, over: Partial<typeof users.$inferInsert> = {}): Promise<{ id: number; isHost: boolean }> {
  const [row] = await base
    .insert(users)
    .values({ login: `u${++serial}`, name: 'U', passwordHash: 'x', roomId: db.roomId, createdAt: 0, ...over })
    .returning({ id: users.id });
  return { id: row.id, isHost: false };
}

/** A request, a source, an advert with a repeat, a rated finding, the numbers and a paid call. */
async function seed(db: Db) {
  const roomId = db.roomId;
  const [request] = await db
    .insert(searchRequests)
    .values({
      roomId,
      kind: 'other',
      title: 't',
      text: 't',
      brief: { looking: 't', author: '', geography: '', languages: '', extract: [] },
      updatedAt: 1,
    })
    .returning({ id: searchRequests.id });
  await db.insert(searchConditions).values({ roomId, requestId: request.id, kind: 'must', text: 'c', createdAt: 0 });
  const [source] = await db
    .insert(searchSources)
    .values({ roomId, kind: 'manual', externalId: `s${++serial}`, title: 'Group', createdAt: 0 })
    .returning({ id: searchSources.id });
  const advert = { roomId, sourceId: source.id, receivedAt: 0, textHash: 'h', expiresAt: 100 };
  const [first] = await db
    .insert(searchItems)
    .values({ ...advert, externalId: `i${++serial}`, text: 'an advert' })
    .returning({ id: searchItems.id });
  const [repeat] = await db
    .insert(searchItems)
    .values({ ...advert, externalId: `i${++serial}`, sameAsId: first.id })
    .returning({ id: searchItems.id });
  await db
    .insert(searchMatches)
    .values({ roomId, requestId: request.id, itemId: first.id, reason: 'screen', rating: 'good', createdAt: 0 });
  await db.insert(searchDailySources).values({ roomId, day: '2026-12-29', sourceId: source.id, received: 2 });
  await db.insert(searchDailyRequests).values({ roomId, day: '2026-12-29', sourceId: source.id, requestId: request.id });
  await db.insert(searchUsage).values({
    roomId,
    month: '2026-12',
    day: '2026-12-29',
    step: 'review',
    requestId: request.id,
    model: 'm',
    state: 'done',
    costMicroUsd: 70,
    createdAt: 0,
  });
  return { requestId: request.id, sourceId: source.id, itemId: first.id, repeatId: repeat.id };
}

async function sizes(db: Db) {
  const tables = {
    requests: searchRequests,
    conditions: searchConditions,
    sources: searchSources,
    items: searchItems,
    matches: searchMatches,
    dailySources: searchDailySources,
    dailyRequests: searchDailyRequests,
    usage: searchUsage,
  };
  const out: Record<string, number> = {};
  for (const [name, table] of Object.entries(tables)) {
    out[name] = (await db.select().from(table).where(eq(table.roomId, db.roomId))).length;
  }
  return out;
}

const FULL = { requests: 1, conditions: 1, sources: 1, items: 2, matches: 1, dailySources: 1, dailyRequests: 1, usage: 1 };

beforeEach(async () => {
  base = await createBaseTestDb();
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
});

describe('who may delete', () => {
  it('lets the owner of the room and a host', async () => {
    const owner = await addUser(a, { isOwner: true });
    const one = await seed(a);
    const two = await seed(a);
    await removeItem(a, owner, one.itemId);
    await removeRequest(a, owner, one.requestId);
    await removeItem(a, HOST, two.itemId);
    await removeRequest(a, HOST, two.requestId);
    expect(await sizes(a)).toMatchObject({ requests: 0, items: 0 });
  });

  it('turns down everybody else before looking for the row', async () => {
    const made = await seed(a);
    const people = [
      await addUser(a),
      await addUser(a, { isOwner: true, disabledAt: 1 }),
      await addUser(b, { isOwner: true }),
    ];
    const denied = { key: 'search.errors.ownerOnly' };
    for (const user of people) {
      await expect(removeRequest(a, user, made.requestId)).rejects.toMatchObject(denied);
      await expect(removeItem(a, user, made.itemId)).rejects.toMatchObject(denied);
      await expect(removeRequest(a, user, 12345)).rejects.toMatchObject(denied);
      await expect(removeItem(a, user, 12345)).rejects.toMatchObject(denied);
    }
    expect(await sizes(a)).toEqual(FULL);
  });

  it('does not find a row of another room or one that is not there', async () => {
    const theirs = await seed(b);
    const missing = { key: 'search.errors.notFound' };
    await expect(removeRequest(a, HOST, theirs.requestId)).rejects.toMatchObject(missing);
    await expect(removeItem(a, HOST, theirs.itemId)).rejects.toMatchObject(missing);
    await expect(removeRequest(a, HOST, 12345)).rejects.toMatchObject(missing);
    await expect(removeItem(a, HOST, 12345)).rejects.toMatchObject(missing);
    expect(await sizes(b)).toEqual(FULL);
  });
});

describe('removeRequest', () => {
  it('takes the conditions, findings and numbers of the request and keeps the bill', async () => {
    const gone = await seed(a);
    await seed(a);

    await removeRequest(a, HOST, gone.requestId);

    expect(await sizes(a)).toEqual({
      requests: 1,
      conditions: 1,
      sources: 2,
      items: 4,
      matches: 1,
      dailySources: 2,
      dailyRequests: 1,
      usage: 2,
    });
    const bill = await a.select().from(searchUsage).where(eq(searchUsage.roomId, a.roomId)).orderBy(searchUsage.id);
    expect(bill.map((row) => [row.requestId === null, row.costMicroUsd])).toEqual([
      [true, 70],
      [false, 70],
    ]);
  });
});

describe('removeItem', () => {
  it('takes the repeats and the findings of every request, and keeps the numbers', async () => {
    const gone = await seed(a);
    const kept = await seed(a);
    await a
      .insert(searchMatches)
      .values({ roomId: a.roomId, requestId: kept.requestId, itemId: gone.itemId, reason: 'screen', createdAt: 0 });

    await removeItem(a, HOST, gone.itemId);

    const items = await a.select({ id: searchItems.id }).from(searchItems).where(eq(searchItems.roomId, a.roomId));
    expect(items.map((row) => row.id).sort((x, y) => x - y)).toEqual([kept.itemId, kept.repeatId]);
    expect(await sizes(a)).toMatchObject({ requests: 2, matches: 1, dailySources: 2, dailyRequests: 2 });
  });

  it('does not take the id of a repeat', async () => {
    const made = await seed(a);
    await expect(removeItem(a, HOST, made.repeatId)).rejects.toMatchObject({ key: 'search.errors.notFound' });
    expect(await sizes(a)).toEqual(FULL);
  });
});

describe('wipeSearch', () => {
  it('erases all the room has collected, keeping its settings and its bill', async () => {
    await setSearchSettings(a, { enabled: false, monthlyLimitUsd: 25 });
    await seed(a);
    await seed(b);
    const [source] = await a.select().from(searchSources).where(eq(searchSources.roomId, a.roomId));
    const many = Array.from({ length: 1100 }, (_, i) => ({
      roomId: a.roomId,
      sourceId: source.id,
      externalId: `many${i}`,
      text: 'an advert',
      receivedAt: 0,
      textHash: 'h',
      expiresAt: 100,
    }));
    for (let i = 0; i < many.length; i += 100) await a.insert(searchItems).values(many.slice(i, i + 100));
    const settings = await getSearchSettings(a);

    await wipeSearch(a);

    expect(await sizes(a)).toEqual({
      requests: 0,
      conditions: 0,
      sources: 0,
      items: 0,
      matches: 0,
      dailySources: 0,
      dailyRequests: 0,
      usage: 1,
    });
    const [bill] = await a.select().from(searchUsage).where(eq(searchUsage.roomId, a.roomId));
    expect(bill).toMatchObject({ requestId: null, costMicroUsd: 70 });
    expect(await getSearchSettings(a)).toEqual(settings);
    expect(await sizes(b)).toEqual(FULL);
  });

  it('deletes the adverts in portions until none is left', async () => {
    const made = await seed(a);
    await seed(b);
    // Two full portions, and the advert of the seed over them: without a limit two deletions would do.
    const many = Array.from({ length: 1000 }, (_, i) => ({
      roomId: a.roomId,
      sourceId: made.sourceId,
      externalId: `many${i}`,
      text: 'an advert',
      receivedAt: 0,
      textHash: 'h',
      expiresAt: 100,
    }));
    await a.insert(searchItems).values(many);
    // The sources would take any left-over advert with them, so the portions are counted too.
    const deletes = vi.spyOn(a, 'delete');

    await wipeSearch(a);

    expect(deletes.mock.calls.filter(([table]) => table === searchItems)).toHaveLength(3);
    deletes.mockRestore();
    expect((await sizes(a)).items).toBe(0);
    expect(await sizes(b)).toEqual(FULL);
  });

  it('is fine with a room that has nothing', async () => {
    await expect(wipeSearch(a)).resolves.toBeUndefined();
  });
});
