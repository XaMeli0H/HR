import { and, eq, exists, gt, inArray, isNull, lte, ne, not, or, sql } from 'drizzle-orm';
import { ALL_ROOMS, type BaseDb } from '@/db';
import { searchItems, searchMatches } from '@/db/schema';
import { forLog } from '@/lib/forLog';
import { countForSources, type SourceDay } from './counters';
import { utcDay } from './time';

/*
 * The search keeps other people's adverts for a short time. The screens do not show what is
 * past its time; here it is deleted for good.
 */

const IMMEDIATE = { behavior: 'immediate' } as const;
/* A portion per transaction: Turso gives a writing transaction five seconds. */
const PORTION = 500;
const PAUSE_MS = 10 * 60_000;
const HOUR_MS = 3_600_000;

/** Deletes a portion of the adverts that are past their time and held by no finding; how many. */
function deleteDeadItems(base: BaseDb, now: number): Promise<number> {
  return base.transaction(async (tx) => {
    const pairOfItem = and(eq(searchMatches.roomId, searchItems.roomId), eq(searchMatches.itemId, searchItems.id));
    const pairs = (which: ReturnType<typeof or>) =>
      exists(tx.select({ id: searchMatches.id }).from(searchMatches).where(and(pairOfItem, which)));
    const livePair = pairs(or(isNull(searchMatches.expiresAt), gt(searchMatches.expiresAt, now)));
    const notSorted = or(ne(searchItems.screenState, 'done'), pairs(ne(searchMatches.state, 'done')));
    const dead = await tx
      .select({
        id: searchItems.id,
        roomId: searchItems.roomId,
        sourceId: searchItems.sourceId,
        // Kept inside `${}`: drizzle strips the table names from columns written here directly.
        unsorted: sql`${notSorted}`.mapWith(Number),
      })
      .from(searchItems)
      // `+`: the index to go by is the one on `expiresAt`, not the one on `sameAsId`.
      .where(and(ALL_ROOMS, sql`+${searchItems.sameAsId} is null`, lte(searchItems.expiresAt, now), not(livePair)))
      .limit(PORTION);
    if (dead.length === 0) return 0;

    const lost = new Map<string, SourceDay>();
    for (const { roomId, sourceId, unsorted } of dead) {
      if (!unsorted) continue;
      const key = `${roomId}:${sourceId}`;
      const sum = lost.get(key) ?? { roomId, sourceId, expired: 0 };
      sum.expired = (sum.expired ?? 0) + 1;
      lost.set(key, sum);
    }
    // One statement: a query for each source would not fit into the time of the transaction.
    await countForSources(tx, utcDay(now), [...lost.values()]);

    // Repeats and pairs go by cascade.
    const ids = dead.map((row) => row.id);
    await tx.delete(searchItems).where(and(ALL_ROOMS, inArray(searchItems.id, ids)));
    return dead.length;
  }, IMMEDIATE);
}

/** Deletes a portion of the pairs past their time; how many. */
function deleteOldPairs(base: BaseDb, now: number): Promise<number> {
  return base.transaction(async (tx) => {
    const old = tx
      .select({ id: searchMatches.id })
      .from(searchMatches)
      .where(and(ALL_ROOMS, lte(searchMatches.expiresAt, now)))
      .limit(PORTION);
    const result = await tx.delete(searchMatches).where(and(ALL_ROOMS, inArray(searchMatches.id, old)));
    return result.rowsAffected;
  }, IMMEDIATE);
}

/* The file driver is synchronous: without a turn of the event loop pages would wait for the whole cleanup. */
const letOthersRun = () => new Promise((resolve) => setImmediate(resolve));

/** Deletes what is past its time in every room, whether its search is on or off. */
export async function cleanupSearch(base: BaseDb, now: number): Promise<void> {
  // Adverts first: the pairs tell which of them were never sorted.
  while ((await deleteDeadItems(base, now)) === PORTION) await letOthersRun();
  await letOthersRun();
  while ((await deleteOldPairs(base, now)) === PORTION) await letOthersRun();
}

/* On `globalThis`: in a Next build the timer and the pages get copies of this module of their own. */
const globalForCleanup = globalThis as unknown as { hrSearchCleanedAt?: number };

/** The same, at most once in ten minutes for the process. Never throws. */
export async function cleanupIfDue(base: BaseDb, now: number): Promise<void> {
  if (now - (globalForCleanup.hrSearchCleanedAt ?? -Infinity) < PAUSE_MS) return;
  // Set before the work: two page requests in a row must not clean twice.
  globalForCleanup.hrSearchCleanedAt = now;
  try {
    await cleanupSearch(base, now);
  } catch (error) {
    console.error('search: cleanup failed', forLog(error));
  }
}

/** Cleans now and every hour from here on. For the server that stays up between requests. */
export function keepSearchClean(base: BaseDb): void {
  const run = () => void cleanupIfDue(base, Date.now());
  run();
  setInterval(run, HOUR_MS).unref();
}
