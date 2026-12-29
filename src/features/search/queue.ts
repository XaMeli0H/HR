import { randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, gt, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db';
import { searchConditions, searchItems, searchMatches, searchRequests, searchSources } from '@/db/schema';
import { CLAIM_MS, MAX_ATTEMPTS, REVIEW_BATCH, SCREEN_BATCH } from './const';
import type { SearchQueueState } from './types';

/*
 * The two queues of the search: adverts for the quick screen, and pairs of a request and an
 * advert for the detailed review. Several portions of work can run at once, so rows are taken
 * by a claim: a token, and a time after which they are free again. One claim makes one call
 * to the model, so all its rows are to be asked about the same requests.
 */

/** The most text one screening call carries, all its adverts together. */
export const SCREEN_CHARS = 24_000;

/** The most answers one review call is asked for: adverts times conditions. A longer answer would be cut off, and paid for. */
const REVIEW_ANSWERS = 60;

export type QueueName = 'screen' | 'review';
export type QueueItem = { id: number; sourceId: number; sourceTitle: string; text: string };
export type ItemsClaim = { token: string; seenBy: number[]; items: QueueItem[] };
export type QueueMatch = { id: number; itemId: number; sourceId: number; sourceTitle: string; text: string };
export type MatchesClaim = { token: string; requestId: number; matches: QueueMatch[] };
export type QueueState = {
  waitingItems: number;
  waitingMatches: number;
  /** held by a portion right now */
  taken: number;
  /** gave up after MAX_ATTEMPTS */
  failed: number;
  activeRequests: number;
};

type Writer = Pick<Db, 'update'>;
type StateColumn = typeof searchItems.screenState | typeof searchMatches.state;
type UntilColumn = typeof searchItems.claimUntil | typeof searchMatches.claimUntil;
type AttemptsColumn = typeof searchItems.attempts | typeof searchMatches.attempts;

const IMMEDIATE = { behavior: 'immediate' } as const;

/*
 * Rows in a claim after no failed tries, after one, after two and more. An advert that breaks
 * every call it is part of must not take its neighbours down with it, so it soon goes alone.
 */
const SCREEN_SIZES = [SCREEN_BATCH, 5, 1];
const REVIEW_SIZES = [REVIEW_BATCH, 2, 1];
const sizeAfter = (attempts: number, sizes: number[]) => sizes[Math.min(attempts, sizes.length - 1)];

const activeRequest = (db: Db) => and(eq(searchRequests.roomId, db.roomId), eq(searchRequests.state, 'active'));

/** The adverts the screen works on. A repeat is not one of them: the first one speaks for it. */
const liveItems = (db: Db, now: number) =>
  and(eq(searchItems.roomId, db.roomId), isNull(searchItems.sameAsId), gt(searchItems.expiresAt, now));

/**
 * The pairs the review works on; those of a paused or archived request wait for it. The time
 * of the advert itself does not matter, because a finding outlives its advert.
 */
const liveMatches = (db: Db, now: number) =>
  and(
    eq(searchMatches.roomId, db.roomId),
    or(isNull(searchMatches.expiresAt), gt(searchMatches.expiresAt, now)),
    inArray(
      searchMatches.requestId,
      db.select({ id: searchRequests.id }).from(searchRequests).where(activeRequest(db)),
    ),
  );

const failedItems = (db: Db, now: number) => and(liveItems(db, now), eq(searchItems.screenState, 'error'));
const failedMatches = (db: Db, now: number) => and(liveMatches(db, now), eq(searchMatches.state, 'error'));

/** What a claim could take: past its time a held row is as good as waiting. The `in` is for the index. */
const free = (state: StateColumn, until: UntilColumn, now: number) =>
  and(inArray(state, ['waiting', 'taken']), or(eq(state, 'waiting'), lte(until, now)));

const held = (state: StateColumn, until: UntilColumn, now: number) => and(eq(state, 'taken'), gt(until, now));

/** What a held row becomes when its claim ends. SQLite works both out from the old `attempts`. */
const ended = (attempts: AttemptsColumn, failed: boolean) => ({
  state: failed
    ? sql<SearchQueueState>`case when ${attempts} + 1 >= ${MAX_ATTEMPTS} then 'error' else 'waiting' end`
    : ('waiting' as const),
  attempts: failed ? sql<number>`${attempts} + 1` : undefined,
  claimToken: null,
  claimUntil: null,
});

async function endItems(tx: Writer, roomId: number, claims: SQL, failed: boolean): Promise<void> {
  const { state: screenState, ...rest } = ended(searchItems.attempts, failed);
  await tx
    .update(searchItems)
    .set({ screenState, ...rest })
    .where(and(eq(searchItems.roomId, roomId), eq(searchItems.screenState, 'taken'), claims));
}

async function endMatches(tx: Writer, roomId: number, claims: SQL, failed: boolean): Promise<void> {
  await tx
    .update(searchMatches)
    .set(ended(searchMatches.attempts, failed))
    .where(and(eq(searchMatches.roomId, roomId), eq(searchMatches.state, 'taken'), claims));
}

/** The first adverts whose texts fit one call together; one that is too long goes alone. */
function fitOneCall(items: QueueItem[]): QueueItem[] {
  let chars = 0;
  return items.filter(({ text }, index) => {
    chars += text.length;
    return index === 0 || chars <= SCREEN_CHARS;
  });
}

/** Takes the next adverts for one screening call: all of them have been shown to the same requests. */
export async function claimItems(db: Db, now: number): Promise<ItemsClaim | null> {
  const { roomId } = db;
  const waiting = and(liveItems(db, now), eq(searchItems.screenState, 'waiting'));
  const order = [asc(searchItems.attempts), desc(searchItems.receivedAt), desc(searchItems.id)];

  return db.transaction(async (tx) => {
    // A portion that died with its server is a failed try: an advert that kills it would go round forever.
    await endItems(tx, roomId, lte(searchItems.claimUntil, now), true);

    const [first] = await tx
      .select({ attempts: searchItems.attempts, seenBy: searchItems.seenBy })
      .from(searchItems)
      .where(waiting)
      .orderBy(...order)
      .limit(1);
    if (!first) return null;

    const rows = await tx
      .select({
        id: searchItems.id,
        sourceId: searchItems.sourceId,
        sourceTitle: searchSources.title,
        text: sql<string>`coalesce(${searchItems.text}, '')`,
      })
      .from(searchItems)
      .innerJoin(searchSources, and(eq(searchSources.id, searchItems.sourceId), eq(searchSources.roomId, roomId)))
      .where(and(waiting, eq(searchItems.attempts, first.attempts), eq(searchItems.seenBy, first.seenBy)))
      .orderBy(...order)
      .limit(sizeAfter(first.attempts, SCREEN_SIZES));
    const items = fitOneCall(rows);

    const token = randomUUID();
    const ids = items.map(({ id }) => id);
    await tx
      .update(searchItems)
      .set({ screenState: 'taken', claimToken: token, claimUntil: now + CLAIM_MS })
      .where(and(eq(searchItems.roomId, roomId), eq(searchItems.screenState, 'waiting'), inArray(searchItems.id, ids)));
    return { token, seenBy: first.seenBy, items };
  }, IMMEDIATE);
}

/** Takes the next pairs for one review call: all of them belong to one request. */
export async function claimMatches(db: Db, now: number): Promise<MatchesClaim | null> {
  const { roomId } = db;
  const waiting = and(liveMatches(db, now), eq(searchMatches.state, 'waiting'));
  const order = [
    // Somebody asked for these and is waiting for the answer.
    desc(eq(searchMatches.reason, 'manual')),
    asc(searchMatches.attempts),
    desc(searchMatches.createdAt),
    desc(searchMatches.id),
  ];

  return db.transaction(async (tx) => {
    await endMatches(tx, roomId, lte(searchMatches.claimUntil, now), true);

    const [first] = await tx
      .select({ requestId: searchMatches.requestId, attempts: searchMatches.attempts })
      .from(searchMatches)
      .where(waiting)
      .orderBy(...order)
      .limit(1);
    if (!first) return null;

    // A query of its own: as a subquery among the fields, drizzle would print the columns without their tables.
    const [{ conditions }] = await tx
      .select({ conditions: count() })
      .from(searchConditions)
      .where(
        and(
          eq(searchConditions.roomId, roomId),
          eq(searchConditions.requestId, first.requestId),
          eq(searchConditions.state, 'active'),
        ),
      );
    const size = Math.min(
      sizeAfter(first.attempts, REVIEW_SIZES),
      Math.max(1, Math.floor(REVIEW_ANSWERS / Math.max(1, conditions))),
    );

    const matches = await tx
      .select({
        id: searchMatches.id,
        itemId: searchMatches.itemId,
        sourceId: searchItems.sourceId,
        sourceTitle: searchSources.title,
        text: sql<string>`coalesce(${searchItems.text}, '')`,
      })
      .from(searchMatches)
      .innerJoin(searchItems, and(eq(searchItems.id, searchMatches.itemId), eq(searchItems.roomId, roomId)))
      .innerJoin(searchSources, and(eq(searchSources.id, searchItems.sourceId), eq(searchSources.roomId, roomId)))
      .where(and(waiting, eq(searchMatches.requestId, first.requestId), eq(searchMatches.attempts, first.attempts)))
      .orderBy(...order)
      .limit(size);

    const token = randomUUID();
    const ids = matches.map(({ id }) => id);
    await tx
      .update(searchMatches)
      .set({ state: 'taken', claimToken: token, claimUntil: now + CLAIM_MS })
      .where(and(eq(searchMatches.roomId, roomId), eq(searchMatches.state, 'waiting'), inArray(searchMatches.id, ids)));
    return { token, requestId: first.requestId, matches };
  }, IMMEDIATE);
}

/** Ends a claim for the rows it still holds: the ones already saved are no longer `taken`. */
async function endClaim(db: Db, queue: QueueName, token: string, failed: boolean): Promise<void> {
  if (queue === 'screen') await endItems(db, db.roomId, eq(searchItems.claimToken, token), failed);
  else await endMatches(db, db.roomId, eq(searchMatches.claimToken, token), failed);
}

/** Puts the rows back as they were: the call was not made, or failed through no fault of theirs. */
export async function releaseClaim(db: Db, queue: QueueName, token: string): Promise<void> {
  await endClaim(db, queue, token, false);
}

/** Puts the rows back with the try counted; after the last try they are given up on. */
export async function failClaim(db: Db, queue: QueueName, token: string): Promise<void> {
  await endClaim(db, queue, token, true);
}

/** Both queues in numbers. One statement, so that the numbers are of one moment. */
export async function queueState(db: Db, now: number): Promise<QueueState> {
  const freeItems = and(liveItems(db, now), free(searchItems.screenState, searchItems.claimUntil, now));
  const freeMatches = and(liveMatches(db, now), free(searchMatches.state, searchMatches.claimUntil, now));
  const heldItems = and(eq(searchItems.roomId, db.roomId), held(searchItems.screenState, searchItems.claimUntil, now));
  const heldMatches = and(
    eq(searchMatches.roomId, db.roomId),
    held(searchMatches.state, searchMatches.claimUntil, now),
  );
  const inBoth = (items: SQL | undefined, matches: SQL | undefined) =>
    sql<number>`${db.$count(searchItems, items)} + ${db.$count(searchMatches, matches)}`;
  const [row] = await db
    .select({
      waitingItems: db.$count(searchItems, freeItems),
      waitingMatches: db.$count(searchMatches, freeMatches),
      taken: inBoth(heldItems, heldMatches),
      failed: inBoth(failedItems(db, now), failedMatches(db, now)),
      activeRequests: count(),
    })
    .from(searchRequests)
    .where(activeRequest(db));
  return row;
}

/** Gives the rows that `queueState` counts as failed a fresh start; how many. */
export async function retryFailed(db: Db, now: number): Promise<number> {
  const [items, matches] = await db.batch([
    db.update(searchItems).set({ screenState: 'waiting', attempts: 0 }).where(failedItems(db, now)),
    db.update(searchMatches).set({ state: 'waiting', attempts: 0 }).where(failedMatches(db, now)),
  ]);
  return items.rowsAffected + matches.rowsAffected;
}
