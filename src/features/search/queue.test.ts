import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, createDb, type BaseDb, type Db } from '@/db';
import { migrate } from '@/db/migrate';
import { searchConditions, searchItems, searchMatches, searchRequests, searchSources } from '@/db/schema';
import { addTestRoom, createTestDb } from '@/test/db';
import { CLAIM_MS, DAY_MS, MAX_ATTEMPTS, REVIEW_BATCH, SCREEN_BATCH } from './const';
import {
  claimItems,
  claimMatches,
  failClaim,
  queueState,
  releaseClaim,
  retryFailed,
  SCREEN_CHARS,
  type ItemsClaim,
  type MatchesClaim,
  type QueueName,
} from './queue';
import type { SearchQueueState, SearchRequestState } from './types';

const NOW = Date.UTC(2026, 11, 28, 12);

type NewItem = Partial<typeof searchItems.$inferInsert>;
type NewMatch = Partial<typeof searchMatches.$inferInsert>;
/** What a queue knows about a row, whichever table it is in. */
type Held = { state: SearchQueueState; attempts: number; claimToken: string | null; claimUntil: number | null };

const FREE: Held = { state: 'waiting', attempts: 0, claimToken: null, claimUntil: null };

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
});

let next = 0;

async function addSource(room: Db, title = 'Chat'): Promise<number> {
  next += 1;
  const [row] = await room
    .insert(searchSources)
    .values({ roomId: room.roomId, kind: 'manual', externalId: `s${next}`, title })
    .returning({ id: searchSources.id });
  return row.id;
}

async function addItem(room: Db, set: NewItem = {}): Promise<number> {
  next += 1;
  const [row] = await room
    .insert(searchItems)
    .values({
      roomId: room.roomId,
      sourceId: set.sourceId ?? (await addSource(room)),
      externalId: `x${next}`,
      text: 'A room to let',
      receivedAt: NOW,
      textHash: 'hash',
      expiresAt: NOW + DAY_MS,
      ...set,
    })
    .returning({ id: searchItems.id });
  return row.id;
}

async function addRequest(room: Db, state: SearchRequestState = 'active'): Promise<number> {
  const [row] = await room
    .insert(searchRequests)
    .values({
      roomId: room.roomId,
      kind: 'other',
      title: 'Flat',
      text: 'Flat',
      brief: { looking: 'flat', author: '', geography: '', languages: '', extract: [] },
      state,
      updatedAt: NOW,
    })
    .returning({ id: searchRequests.id });
  return row.id;
}

async function addMatch(room: Db, requestId: number, set: NewMatch = {}): Promise<number> {
  const [row] = await room
    .insert(searchMatches)
    .values({
      roomId: room.roomId,
      requestId,
      itemId: set.itemId ?? (await addItem(room, { screenState: 'done' })),
      reason: 'screen',
      createdAt: NOW,
      ...set,
    })
    .returning({ id: searchMatches.id });
  return row.id;
}

/** A row of either queue, for the rules the two have in common. */
async function addRow(room: Db, queue: QueueName, { state, ...claim }: Held): Promise<number> {
  return queue === 'screen'
    ? addItem(room, { screenState: state, ...claim })
    : addMatch(room, await addRequest(room), { state, ...claim });
}

async function held(room: Db, queue: QueueName, id: number): Promise<Held> {
  if (queue === 'screen') {
    const { screenState: state, attempts, claimToken, claimUntil } = searchItems;
    const [row] = await room
      .select({ state, attempts, claimToken, claimUntil })
      .from(searchItems)
      .where(and(eq(searchItems.id, id), eq(searchItems.roomId, room.roomId)));
    return row;
  }
  const { state, attempts, claimToken, claimUntil } = searchMatches;
  const [row] = await room
    .select({ state, attempts, claimToken, claimUntil })
    .from(searchMatches)
    .where(and(eq(searchMatches.id, id), eq(searchMatches.roomId, room.roomId)));
  return row;
}

const claimFrom = (room: Db, queue: QueueName, now = NOW) =>
  queue === 'screen' ? claimItems(room, now) : claimMatches(room, now);

const itemIds = (claim: ItemsClaim | null) => claim?.items.map(({ id }) => id);
const matchIds = (claim: MatchesClaim | null) => claim?.matches.map(({ id }) => id);

describe('claimItems', () => {
  it('gives null when nothing waits', async () => {
    expect(await claimItems(db, NOW)).toBeNull();
  });

  it('holds the rows it gives and counts no try yet', async () => {
    const sourceId = await addSource(db, 'Flats of the city');
    const id = await addItem(db, { sourceId, text: 'A room by the park', seenBy: [3], attempts: 1 });

    const claim = await claimItems(db, NOW);

    expect(claim).toEqual({
      token: expect.any(String),
      seenBy: [3],
      items: [{ id, sourceId, sourceTitle: 'Flats of the city', text: 'A room by the park' }],
    });
    expect(await held(db, 'screen', id)).toEqual({
      state: 'taken',
      attempts: 1,
      claimToken: claim?.token,
      claimUntil: NOW + CLAIM_MS,
    });
  });

  it('takes the untried first, then the newest', async () => {
    const tried = await addItem(db, { attempts: 1, receivedAt: NOW });
    const older = await addItem(db, { receivedAt: NOW - 2 });
    const newer = await addItem(db, { receivedAt: NOW - 1 });
    const newest = await addItem(db, { receivedAt: NOW - 1 });

    expect(itemIds(await claimItems(db, NOW))).toEqual([newest, newer, older]);
    expect(itemIds(await claimItems(db, NOW))).toEqual([tried]);
  });

  it('keeps together only adverts that have seen the same requests', async () => {
    const older = await addItem(db, { receivedAt: NOW - 2, seenBy: [1, 2] });
    const unseen = await addItem(db, { receivedAt: NOW - 1 });
    const newest = await addItem(db, { receivedAt: NOW, seenBy: [1, 2] });

    const first = await claimItems(db, NOW);
    expect(first?.seenBy).toEqual([1, 2]);
    expect(itemIds(first)).toEqual([newest, older]);

    const second = await claimItems(db, NOW);
    expect(second?.seenBy).toEqual([]);
    expect(itemIds(second)).toEqual([unseen]);
  });

  it.each([
    [0, SCREEN_BATCH],
    [1, 5],
    [2, 1],
    [3, 1],
  ])('after %i failed tries takes up to %i at a time', async (attempts, size) => {
    for (let i = 0; i <= size; i++) await addItem(db, { attempts });
    expect(itemIds(await claimItems(db, NOW))).toHaveLength(size);
  });

  it.each([
    ['as many adverts as fit', [SCREEN_CHARS / 2, SCREEN_CHARS / 2, 1], 2],
    ['no short advert past a long one', [1, SCREEN_CHARS, 1], 1],
    ['an advert longer than the limit alone', [SCREEN_CHARS + 1, 1], 1],
  ])('limits the text of one call: takes %s', async (_, lengths, fit) => {
    const ids: number[] = [];
    for (const length of lengths) {
      ids.push(await addItem(db, { text: 'x'.repeat(length), receivedAt: NOW - ids.length }));
    }
    expect(itemIds(await claimItems(db, NOW))).toEqual(ids.slice(0, fit));
    // What did not fit has not been taken.
    expect(itemIds(await claimItems(db, NOW))?.[0]).toBe(ids[fit]);
  });

  it('leaves out repeats, adverts past their time and those not waiting', async () => {
    const first = await addItem(db, { screenState: 'done' });
    await addItem(db, { sameAsId: first });
    await addItem(db, { expiresAt: NOW });
    await addItem(db, { screenState: 'error' });

    expect(await claimItems(db, NOW)).toBeNull();
  });
});

describe('claimMatches', () => {
  it('gives null when nothing waits', async () => {
    await addRequest(db);
    expect(await claimMatches(db, NOW)).toBeNull();
  });

  it('holds the rows it gives and counts no try yet', async () => {
    const requestId = await addRequest(db);
    const sourceId = await addSource(db, 'Flats of the city');
    const itemId = await addItem(db, { sourceId, text: 'A room by the park', screenState: 'done' });
    const id = await addMatch(db, requestId, { itemId, attempts: 1 });

    const claim = await claimMatches(db, NOW);

    expect(claim).toEqual({
      token: expect.any(String),
      requestId,
      matches: [{ id, itemId, sourceId, sourceTitle: 'Flats of the city', text: 'A room by the park' }],
    });
    expect(await held(db, 'review', id)).toEqual({
      state: 'taken',
      attempts: 1,
      claimToken: claim?.token,
      claimUntil: NOW + CLAIM_MS,
    });
  });

  it('takes what a person asked for first, then the newest', async () => {
    const requestId = await addRequest(db);
    const asked = await addMatch(db, requestId, { reason: 'manual', createdAt: NOW - 3 });
    const older = await addMatch(db, requestId, { createdAt: NOW - 2 });
    const newer = await addMatch(db, requestId, { createdAt: NOW - 1 });
    const newest = await addMatch(db, requestId, { createdAt: NOW - 1 });

    expect(matchIds(await claimMatches(db, NOW))).toEqual([asked, newest, newer, older]);
  });

  it('takes the untried before the tried, unless a person waits', async () => {
    const requestId = await addRequest(db);
    const tried = await addMatch(db, requestId, { attempts: 1, createdAt: NOW });
    const untried = await addMatch(db, requestId, { createdAt: NOW - 1 });
    const asked = await addMatch(db, requestId, { reason: 'manual', attempts: 2, createdAt: NOW - 2 });

    expect(matchIds(await claimMatches(db, NOW))).toEqual([asked]);
    expect(matchIds(await claimMatches(db, NOW))).toEqual([untried]);
    expect(matchIds(await claimMatches(db, NOW))).toEqual([tried]);
  });

  it('keeps together only pairs of one request', async () => {
    const flat = await addRequest(db);
    const sofa = await addRequest(db);
    const older = await addMatch(db, flat, { createdAt: NOW - 2 });
    const other = await addMatch(db, sofa, { createdAt: NOW - 1 });
    const newest = await addMatch(db, flat, { createdAt: NOW });

    const first = await claimMatches(db, NOW);
    expect(first?.requestId).toBe(flat);
    expect(matchIds(first)).toEqual([newest, older]);

    const second = await claimMatches(db, NOW);
    expect(second?.requestId).toBe(sofa);
    expect(matchIds(second)).toEqual([other]);
  });

  it.each([
    [0, REVIEW_BATCH],
    [1, 2],
    [2, 1],
    [3, 1],
  ])('after %i failed tries takes up to %i at a time', async (attempts, size) => {
    const requestId = await addRequest(db);
    for (let i = 0; i <= size; i++) await addMatch(db, requestId, { attempts });
    expect(matchIds(await claimMatches(db, NOW))).toHaveLength(size);
  });

  async function addConditions(room: Db, requestId: number, howMany: number, state: 'active' | 'off' = 'active') {
    const row = { roomId: room.roomId, requestId, kind: 'must' as const, text: 'Two rooms', state, createdAt: NOW };
    await room.insert(searchConditions).values(Array.from({ length: howMany }, () => row));
  }

  // A review answers every condition about every advert, and a long answer is cut off.
  it.each([
    [12, 0, 5],
    [15, 0, 4],
    [30, 0, 2],
    [30, 1, 2],
    [30, 2, 1],
    [61, 0, 1],
  ])('with %i conditions and %i failed tries takes %i pairs', async (conditions, attempts, size) => {
    const requestId = await addRequest(db);
    await addConditions(db, requestId, conditions);
    for (let i = 0; i <= REVIEW_BATCH; i++) await addMatch(db, requestId, { attempts });
    expect(matchIds(await claimMatches(db, NOW))).toHaveLength(size);
  });

  it('counts only the active conditions of the request and of the room for the size', async () => {
    const requestId = await addRequest(db);
    await addConditions(db, requestId, 12);
    await addConditions(db, requestId, 30, 'off');
    await addConditions(db, await addRequest(db, 'paused'), 30);
    // A row of another room that names our request: the room is to be asked for, not only the request.
    await addConditions(await addTestRoom(db, 'Other'), requestId, 30);
    for (let i = 0; i <= REVIEW_BATCH; i++) await addMatch(db, requestId);

    expect(matchIds(await claimMatches(db, NOW))).toHaveLength(REVIEW_BATCH);
  });

  it('leaves out requests that are not live, pairs past their time and those not waiting', async () => {
    const live = await addRequest(db);
    const paused = await addMatch(db, await addRequest(db, 'paused'));
    const archived = await addMatch(db, await addRequest(db, 'archived'));
    await addMatch(db, live, { expiresAt: NOW });
    await addMatch(db, live, { state: 'done' });
    await addMatch(db, live, { state: 'error' });

    expect(await claimMatches(db, NOW)).toBeNull();
    // They go on once the request does.
    expect(await held(db, 'review', paused)).toEqual(FREE);
    expect(await held(db, 'review', archived)).toEqual(FREE);
  });

  it('takes a pair that outlives its advert', async () => {
    const itemId = await addItem(db, { screenState: 'done', expiresAt: NOW });
    const id = await addMatch(db, await addRequest(db), { itemId, expiresAt: NOW + 1 });

    expect(matchIds(await claimMatches(db, NOW))).toEqual([id]);
  });
});

describe.each(['screen', 'review'] as const)('claims of the %s queue', (queue) => {
  it('do not give a row again while it is held', async () => {
    const id = await addRow(db, queue, FREE);
    await claimFrom(db, queue);
    const before = await held(db, queue, id);

    expect(await claimFrom(db, queue)).toBeNull();
    expect(await claimFrom(db, queue, NOW + CLAIM_MS - 1)).toBeNull();
    expect(await held(db, queue, id)).toEqual(before);
  });

  it('give an empty text for an advert without one', async () => {
    const itemId = await addItem(db, { text: null, screenState: queue === 'screen' ? 'waiting' : 'done' });
    if (queue === 'review') await addMatch(db, await addRequest(db), { itemId });

    const claim = await claimFrom(db, queue);

    expect(claim && ('items' in claim ? claim.items : claim.matches)).toMatchObject([{ text: '' }]);
  });

  it('count a portion that died as a failed try, and give up after the last one', async () => {
    const id = await addRow(db, queue, FREE);

    for (let tries = 0; tries < MAX_ATTEMPTS; tries++) {
      const now = NOW + tries * CLAIM_MS;
      const claim = await claimFrom(db, queue, now);
      expect(await held(db, queue, id)).toEqual({
        state: 'taken',
        attempts: tries,
        claimToken: claim?.token,
        claimUntil: now + CLAIM_MS,
      });
    }

    expect(await claimFrom(db, queue, NOW + MAX_ATTEMPTS * CLAIM_MS)).toBeNull();
    expect(await held(db, queue, id)).toEqual({ ...FREE, state: 'error', attempts: MAX_ATTEMPTS });
  });

  it('put the rows back without counting a try when released', async () => {
    const id = await addRow(db, queue, { ...FREE, attempts: 2 });
    const claim = await claimFrom(db, queue);

    await releaseClaim(db, queue, claim?.token ?? '');

    expect(await held(db, queue, id)).toEqual({ ...FREE, attempts: 2 });
  });

  it('count a try when failed, and give up after the last one', async () => {
    const id = await addRow(db, queue, FREE);

    for (let tries = 1; tries < MAX_ATTEMPTS; tries++) {
      const claim = await claimFrom(db, queue);
      await failClaim(db, queue, claim?.token ?? '');
      expect(await held(db, queue, id)).toEqual({ ...FREE, attempts: tries });
    }

    const last = await claimFrom(db, queue);
    await failClaim(db, queue, last?.token ?? '');
    expect(await held(db, queue, id)).toEqual({ ...FREE, state: 'error', attempts: MAX_ATTEMPTS });
  });

  it.each([
    ['releaseClaim', releaseClaim],
    ['failClaim', failClaim],
  ])('are ended by %s for the rows still held by it only', async (_, end) => {
    const saved: Held = { state: 'done', attempts: 0, claimToken: 'mine', claimUntil: NOW + 1 };
    const foreign: Held = { state: 'taken', attempts: 0, claimToken: 'theirs', claimUntil: NOW + 1 };
    const savedId = await addRow(db, queue, saved);
    const foreignId = await addRow(db, queue, foreign);

    await end(db, queue, 'mine');

    expect(await held(db, queue, savedId)).toEqual(saved);
    expect(await held(db, queue, foreignId)).toEqual(foreign);
  });

  it('of one room are out of reach of another', async () => {
    const other = await addTestRoom(db, 'Other');
    const waiting = await addRow(db, queue, FREE);
    expect(await claimFrom(other, queue)).toBeNull();
    expect(await held(db, queue, waiting)).toEqual(FREE);

    const dead: Held = { state: 'taken', attempts: 0, claimToken: 'dead', claimUntil: NOW };
    const deadId = await addRow(db, queue, dead);
    await claimFrom(other, queue);
    await releaseClaim(other, queue, 'dead');
    await failClaim(other, queue, 'dead');
    expect(await held(db, queue, deadId)).toEqual(dead);
  });
});

/*
 * This one needs a database file: the database in memory has a single connection, and a second
 * transaction there is refused instead of waiting for its turn.
 */
describe('claims at the same moment', () => {
  let dir: string;
  let base: BaseDb;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'hr-search-queue-'));
    base = createDb(`file:${path.join(dir, 'hr.db')}`);
    await migrate(base);
    db = await addTestRoom(base);
  });

  afterEach(async () => {
    closeDb(base);
    await rm(dir, { recursive: true, force: true });
  });

  it.each(['screen', 'review'] as const)('get different rows of the %s queue', async (queue) => {
    const ids: number[] = [];
    for (const attempts of [0, 1, 2]) ids.push(await addRow(db, queue, { ...FREE, attempts }));

    const claims = await Promise.all([1, 2, 3, 4].map(() => claimFrom(db, queue)));

    const tokens = claims.flatMap((claim) => (claim ? [claim.token] : []));
    expect(tokens).toHaveLength(3);
    const holders = await Promise.all(ids.map(async (id) => (await held(db, queue, id)).claimToken));
    expect(holders.toSorted()).toEqual(tokens.toSorted());
  });
});

describe('queueState', () => {
  const taken = { claimToken: 'token', claimUntil: NOW + 1 };
  const overdue = { claimToken: 'token', claimUntil: NOW };

  it('is all zeros for an empty room', async () => {
    expect(await queueState(db, NOW)).toEqual({
      waitingItems: 0,
      waitingMatches: 0,
      taken: 0,
      failed: 0,
      activeRequests: 0,
    });
  });

  it('counts what a claim could take, what is held and what failed', async () => {
    const live = await addRequest(db);
    await addRequest(db);
    const paused = await addRequest(db, 'paused');
    await addRequest(db, 'archived');

    const first = await addItem(db, { screenState: 'done' });
    await addItem(db);
    await addItem(db, { attempts: 1 });
    await addItem(db, { screenState: 'taken', ...overdue });
    await addItem(db, { screenState: 'taken', ...taken });
    await addItem(db, { screenState: 'error' });
    for (const screenState of ['waiting', 'error'] as const) {
      await addItem(db, { screenState, sameAsId: first });
      await addItem(db, { screenState, expiresAt: NOW });
    }

    await addMatch(db, live);
    await addMatch(db, live, { state: 'taken', ...overdue });
    await addMatch(db, live, { state: 'taken', ...taken });
    // Paused while a portion was at work: the portion still holds it.
    await addMatch(db, paused, { state: 'taken', ...taken });
    await addMatch(db, live, { state: 'error', expiresAt: NOW + 1 });
    await addMatch(db, live, { state: 'done' });
    for (const state of ['waiting', 'error'] as const) {
      await addMatch(db, paused, { state });
      await addMatch(db, live, { state, expiresAt: NOW });
    }

    expect(await queueState(db, NOW)).toEqual({
      waitingItems: 3,
      waitingMatches: 2,
      taken: 3,
      failed: 2,
      activeRequests: 2,
    });
  });

  it('counts the waiting adverts of a room without a live request', async () => {
    await addItem(db);
    expect(await queueState(db, NOW)).toMatchObject({ waitingItems: 1, activeRequests: 0 });
  });

  it('counts one room only', async () => {
    const other = await addTestRoom(db, 'Other');
    const requestId = await addRequest(db);
    await addItem(db);
    await addItem(db, { screenState: 'taken', ...taken });
    await addItem(db, { screenState: 'error' });
    await addMatch(db, requestId);
    await addMatch(db, requestId, { state: 'taken', ...taken });
    await addMatch(db, requestId, { state: 'error' });

    expect(await queueState(other, NOW)).toEqual({
      waitingItems: 0,
      waitingMatches: 0,
      taken: 0,
      failed: 0,
      activeRequests: 0,
    });
  });
});

describe('retryFailed', () => {
  const GIVEN_UP: Held = { ...FREE, state: 'error', attempts: MAX_ATTEMPTS };

  it('puts back exactly the rows counted as failed', async () => {
    const live = await addRequest(db);
    const failed = { state: 'error', attempts: MAX_ATTEMPTS } as const;
    const item = await addItem(db, { screenState: 'error', attempts: MAX_ATTEMPTS });
    const match = await addMatch(db, live, failed);
    const expiredItem = await addItem(db, { screenState: 'error', attempts: MAX_ATTEMPTS, expiresAt: NOW });
    const expiredMatch = await addMatch(db, live, { ...failed, expiresAt: NOW });
    const pausedMatch = await addMatch(db, await addRequest(db, 'paused'), failed);
    const before = await queueState(db, NOW);

    expect(await retryFailed(db, NOW)).toBe(before.failed);

    expect(before).toMatchObject({ waitingItems: 0, waitingMatches: 0, failed: 2 });
    expect(await queueState(db, NOW)).toMatchObject({ waitingItems: 1, waitingMatches: 1, failed: 0 });
    expect(await held(db, 'screen', item)).toEqual(FREE);
    expect(await held(db, 'review', match)).toEqual(FREE);
    expect(await held(db, 'screen', expiredItem)).toEqual(GIVEN_UP);
    expect(await held(db, 'review', expiredMatch)).toEqual(GIVEN_UP);
    expect(await held(db, 'review', pausedMatch)).toEqual(GIVEN_UP);
  });

  it('puts back nothing when nothing failed', async () => {
    const done = await addItem(db, { screenState: 'done', attempts: 1 });

    expect(await retryFailed(db, NOW)).toBe(0);
    expect(await held(db, 'screen', done)).toEqual({ ...FREE, state: 'done', attempts: 1 });
  });

  it('puts back the rows of one room only', async () => {
    const other = await addTestRoom(db, 'Other');
    const item = await addRow(db, 'screen', GIVEN_UP);
    const match = await addRow(db, 'review', GIVEN_UP);

    expect(await retryFailed(other, NOW)).toBe(0);
    expect(await held(db, 'screen', item)).toEqual(GIVEN_UP);
    expect(await held(db, 'review', match)).toEqual(GIVEN_UP);
  });
});
