import { and, asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BaseDb, Db } from '@/db';
import type { SearchRequestState } from '@/db/enums';
import { searchItems, searchMatches, searchRequests, searchSources } from '@/db/schema';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import { countRecheck, startRecheck } from './recheck';

const NOW = Date.UTC(2026, 11, 29, 12);

type Item = typeof searchItems.$inferInsert;

let base: BaseDb;
let a: Db;
let b: Db;
let sourceA: number;
let sourceB: number;
let requestA: number;
let external = 0;

async function addSource(db: Db): Promise<number> {
  const [row] = await db
    .insert(searchSources)
    .values({ roomId: db.roomId, kind: 'manual', externalId: 'group', title: 'Group' })
    .returning({ id: searchSources.id });
  return row.id;
}

async function addRequest(db: Db, state: SearchRequestState = 'active'): Promise<number> {
  const [row] = await db
    .insert(searchRequests)
    .values({
      roomId: db.roomId,
      kind: 'other',
      title: 'Sofa',
      text: 'Sofa',
      brief: { looking: 'Sofa', author: '', geography: '', languages: '', extract: [] },
      state,
      updatedAt: 1,
    })
    .returning({ id: searchRequests.id });
  return row.id;
}

/** An advert that has been through the quick screen and may be looked at again. */
async function addItem(db: Db, sourceId: number, over: Partial<Item> = {}): Promise<number> {
  external += 1;
  const [row] = await db
    .insert(searchItems)
    .values({
      roomId: db.roomId,
      sourceId,
      externalId: `e${external}`,
      text: 'A sofa is given away in Berlin',
      receivedAt: NOW - 1000,
      textHash: `h${external}`,
      screenState: 'done',
      expiresAt: NOW + 1000,
      ...over,
    })
    .returning({ id: searchItems.id });
  return row.id;
}

const items = (db: Db) => db.select().from(searchItems).where(eq(searchItems.roomId, db.roomId)).orderBy(asc(searchItems.id));

async function item(db: Db, id: number) {
  const [row] = await db
    .select()
    .from(searchItems)
    .where(and(eq(searchItems.roomId, db.roomId), eq(searchItems.id, id)));
  return row;
}

beforeEach(async () => {
  base = await createBaseTestDb();
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
  sourceA = await addSource(a);
  sourceB = await addSource(b);
  requestA = await addRequest(a);
});

/** Both functions must agree on whether the advert is taken. */
async function expectTaken(taken: number) {
  await expect(countRecheck(a, requestA, NOW)).resolves.toMatchObject({ count: taken });
  await expect(startRecheck(a, requestA, NOW)).resolves.toBe(taken);
}

describe('which adverts are looked at again', () => {
  it('takes a screened advert and puts it back in the queue', async () => {
    const id = await addItem(a, sourceA, { seenBy: [requestA + 100], attempts: 2, claimToken: 't', claimUntil: 5 });
    const before = await item(a, id);
    await expectTaken(1);
    await expect(item(a, id)).resolves.toEqual({
      ...before,
      screenState: 'waiting',
      attempts: 0,
      claimToken: null,
      claimUntil: null,
    });
  });

  it('takes an advert that ended in an error', async () => {
    const id = await addItem(a, sourceA, { screenState: 'error', attempts: 3 });
    await expectTaken(1);
    await expect(item(a, id)).resolves.toMatchObject({ screenState: 'waiting', attempts: 0 });
  });

  it('leaves a repeat alone', async () => {
    const first = await addItem(a, sourceA, { expiresAt: NOW - 1 });
    await addItem(a, sourceA, { sameAsId: first, text: null });
    await expectTaken(0);
  });

  it('leaves an expired advert alone, one that expires right now included', async () => {
    await addItem(a, sourceA, { expiresAt: NOW - 1 });
    await addItem(a, sourceA, { expiresAt: NOW });
    await expectTaken(0);
  });

  it.each(['waiting', 'taken'] as const)('leaves a %s advert alone', async (screenState) => {
    const id = await addItem(a, sourceA, { screenState, attempts: 1, claimToken: 't', claimUntil: 5 });
    const before = await item(a, id);
    await expectTaken(0);
    await expect(item(a, id)).resolves.toEqual(before);
  });

  it('leaves alone an advert the request has seen', async () => {
    await addItem(a, sourceA, { seenBy: [requestA + 1, requestA] });
    await expectTaken(0);
  });

  it('leaves alone an advert already paired with the request, not one paired with another', async () => {
    const paired = await addItem(a, sourceA);
    const other = await addItem(a, sourceA);
    const another = await addRequest(a);
    await a.insert(searchMatches).values([
      { roomId: a.roomId, requestId: requestA, itemId: paired, reason: 'manual' },
      { roomId: a.roomId, requestId: another, itemId: other, reason: 'screen' },
    ]);
    await expectTaken(1);
    await expect(item(a, paired)).resolves.toMatchObject({ screenState: 'done' });
    await expect(item(a, other)).resolves.toMatchObject({ screenState: 'waiting' });
  });

  it('has nothing left for a second start', async () => {
    await addItem(a, sourceA);
    await addItem(a, sourceA);
    await expect(startRecheck(a, requestA, NOW)).resolves.toBe(2);
    await expect(startRecheck(a, requestA, NOW)).resolves.toBe(0);
  });
});

describe('countRecheck', () => {
  it('says about what looking at them costs', async () => {
    await expect(countRecheck(a, requestA, NOW)).resolves.toEqual({ count: 0, minMicroUsd: 0, maxMicroUsd: 0 });
    for (let i = 0; i < 3; i++) await addItem(a, sourceA);
    await expect(countRecheck(a, requestA, NOW)).resolves.toEqual({ count: 3, minMicroUsd: 6000, maxMicroUsd: 21_000 });
  });
});

describe('refusals and rooms', () => {
  async function refusedWith(requestId: number, key: string) {
    await expect(startRecheck(a, requestId, NOW)).rejects.toMatchObject({ key });
  }

  it.each([
    ['archived', 'search.errors.archived'],
    ['paused', 'search.errors.paused'],
  ] as const)('refuses a request that is %s and touches nothing', async (state, key) => {
    await addItem(a, sourceA);
    await refusedWith(await addRequest(a, state), key);
    await expect(items(a)).resolves.toMatchObject([{ screenState: 'done' }]);
  });

  it("refuses another room's request", async () => {
    await addItem(a, sourceA);
    await refusedWith(await addRequest(b), 'search.errors.notFound');
    await expect(items(a)).resolves.toMatchObject([{ screenState: 'done' }]);
  });

  it("neither counts nor touches another room's adverts", async () => {
    await addItem(a, sourceA);
    await addItem(b, sourceB);
    await addItem(b, sourceB);
    await expectTaken(1);
    await expect(items(b)).resolves.toMatchObject([{ screenState: 'done' }, { screenState: 'done' }]);
  });
});
