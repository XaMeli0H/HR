import { and, count, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { searchItems, searchMatches, searchRequests } from '@/db/schema';
import { AppError } from '@/lib/action';

/*
 * "Check what is collected": a request sees only what comes after it, so the adverts still
 * kept can be put back in the queue of the quick screen for it.
 */

/*
 * About what one advert costs to look at, in millionths of a dollar: some $2 to $7 per thousand
 * adverts, the more the larger the share of them that passes the quick screen.
 */
const ADVERT_MIN_MICRO_USD = 2000;
const ADVERT_MAX_MICRO_USD = 7000;

export type RecheckEstimate = { count: number; minMicroUsd: number; maxMicroUsd: number };

const IMMEDIATE = { behavior: 'immediate' } as const;

/** The adverts this request has not seen. Waiting and taken ones are left out: it will see them anyway. */
function unseen(roomId: number, requestId: number, now: number) {
  return and(
    eq(searchItems.roomId, roomId),
    isNull(searchItems.sameAsId),
    gt(searchItems.expiresAt, now),
    inArray(searchItems.screenState, ['done', 'error']),
    sql`not exists (select 1 from json_each(${searchItems.seenBy}) where value = ${requestId})`,
    sql`not exists (select 1 from ${searchMatches} where ${searchMatches.roomId} = ${roomId}
      and ${searchMatches.requestId} = ${requestId} and ${searchMatches.itemId} = ${searchItems.id})`,
  );
}

/** How many collected adverts this request has not seen yet, and about what looking at them costs. */
export async function countRecheck(db: Db, requestId: number, now: number): Promise<RecheckEstimate> {
  const [row] = await db
    .select({ total: count() })
    .from(searchItems)
    .where(unseen(db.roomId, requestId, now));
  return { count: row.total, minMicroUsd: row.total * ADVERT_MIN_MICRO_USD, maxMicroUsd: row.total * ADVERT_MAX_MICRO_USD };
}

/** Puts those adverts back in the queue of the quick screen; how many. */
export async function startRecheck(db: Db, requestId: number, now: number): Promise<number> {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const [request] = await tx
      .select({ state: searchRequests.state })
      .from(searchRequests)
      .where(and(eq(searchRequests.id, requestId), eq(searchRequests.roomId, roomId)));
    if (!request) throw new AppError('search.errors.notFound');
    if (request.state === 'archived') throw new AppError('search.errors.archived');
    if (request.state === 'paused') throw new AppError('search.errors.paused');
    const result = await tx
      .update(searchItems)
      .set({ screenState: 'waiting', attempts: 0, claimToken: null, claimUntil: null })
      .where(unseen(roomId, requestId, now));
    return result.rowsAffected;
  }, IMMEDIATE);
}
