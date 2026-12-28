import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BaseDb, Db } from '@/db';
import { searchDailyRequests, searchDailySources, searchRequests, searchSources } from '@/db/schema';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import { countForRequest, countForSource } from './counters';

const DAY = '2026-12-28';

let base: BaseDb;
let a: Db;
let b: Db;

async function addSource(db: Db, title: string): Promise<number> {
  const [row] = await db
    .insert(searchSources)
    .values({ roomId: db.roomId, kind: 'manual', externalId: title.toLowerCase(), title })
    .returning({ id: searchSources.id });
  return row.id;
}

async function addRequest(db: Db, title: string): Promise<number> {
  const [row] = await db
    .insert(searchRequests)
    .values({
      roomId: db.roomId,
      kind: 'other',
      title,
      text: title,
      brief: { looking: title, author: '', geography: '', languages: '', extract: [] },
      updatedAt: 1,
    })
    .returning({ id: searchRequests.id });
  return row.id;
}

const sourceRows = (db: Db) => db.select().from(searchDailySources).where(eq(searchDailySources.roomId, db.roomId));
const requestRows = (db: Db) => db.select().from(searchDailyRequests).where(eq(searchDailyRequests.roomId, db.roomId));

beforeEach(async () => {
  base = await createBaseTestDb();
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
});

describe('countForSource', () => {
  it('makes the day row on the first count and adds to it afterwards', async () => {
    const source = await addSource(a, 'Group');
    await countForSource(a, a.roomId, DAY, source, { received: 5, repeats: 1 });
    await countForSource(a, a.roomId, DAY, source, { received: 2, dropped: 2, screenedOut: 3, expired: 1 });

    expect(await sourceRows(a)).toEqual([
      { roomId: a.roomId, day: DAY, sourceId: source, received: 7, repeats: 1, dropped: 2, screenedOut: 3, expired: 1 },
    ]);
  });

  it('keeps days, sources and rooms apart', async () => {
    const one = await addSource(a, 'One');
    const two = await addSource(a, 'Two');
    const other = await addSource(b, 'One');
    await countForSource(a, a.roomId, DAY, one, { received: 1 });
    await countForSource(a, a.roomId, '2026-12-29', one, { received: 10 });
    await countForSource(a, a.roomId, DAY, two, { received: 100 });
    await countForSource(b, b.roomId, DAY, other, { received: 1000 });

    const rows = await sourceRows(a);
    expect(rows.map((r) => [r.day, r.sourceId, r.received]).sort()).toEqual(
      [
        [DAY, one, 1],
        ['2026-12-29', one, 10],
        [DAY, two, 100],
      ].sort(),
    );
    expect((await sourceRows(b)).map((r) => r.received)).toEqual([1000]);
  });

  it('writes nothing when there is nothing to add', async () => {
    const source = await addSource(a, 'Group');
    await countForSource(a, a.roomId, DAY, source, {});
    await countForSource(a, a.roomId, DAY, source, { received: 0, repeats: 0 });
    expect(await sourceRows(a)).toEqual([]);
  });

  it('works inside a transaction', async () => {
    const source = await addSource(a, 'Group');
    await a.transaction(async (tx) => {
      await countForSource(tx, a.roomId, DAY, source, { received: 1 });
      await countForSource(tx, a.roomId, DAY, source, { received: 1 });
    });
    expect((await sourceRows(a))[0].received).toBe(2);
  });
});

describe('countForRequest', () => {
  it('makes the day row on the first count and adds to it afterwards', async () => {
    const source = await addSource(a, 'Group');
    const request = await addRequest(a, 'Sofa');
    await countForRequest(a, a.roomId, DAY, source, request, { reviewed: 3, fits: 1, maybe: 1, no: 1 });
    await countForRequest(a, a.roomId, DAY, source, request, { reviewed: 1, no: 1 });

    expect(await requestRows(a)).toEqual([
      { roomId: a.roomId, day: DAY, sourceId: source, requestId: request, reviewed: 4, fits: 1, maybe: 1, no: 2 },
    ]);
  });

  it('keeps requests apart and writes nothing when there is nothing to add', async () => {
    const source = await addSource(a, 'Group');
    const sofa = await addRequest(a, 'Sofa');
    const house = await addRequest(a, 'House');
    await countForRequest(a, a.roomId, DAY, source, sofa, { reviewed: 1, fits: 1 });
    await countForRequest(a, a.roomId, DAY, source, house, { reviewed: 2, maybe: 2 });
    await countForRequest(a, a.roomId, DAY, source, house, {});

    const [forSofa] = await a
      .select()
      .from(searchDailyRequests)
      .where(and(eq(searchDailyRequests.roomId, a.roomId), eq(searchDailyRequests.requestId, sofa)));
    expect(forSofa).toMatchObject({ reviewed: 1, fits: 1, maybe: 0, no: 0 });
    expect(await requestRows(a)).toHaveLength(2);
  });
});
