import { sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { searchDailyRequests, searchDailySources } from '@/db/schema';

/*
 * Daily counts of the search. They are kept apart from the adverts because adverts are
 * deleted by age while "how many came and what became of them" must stay. `day` is a UTC
 * day (`utcDay`). All of them add to the day's row and make it when it is not there.
 */

type Writer = Pick<Db, 'insert'>;

export type SourceCounts = {
  /** everything that came in */
  received?: number;
  /** of those, repeats of an advert already here */
  repeats?: number;
  /** of those, thrown away before any model saw them */
  dropped?: number;
  /** the quick screen found no request they could suit */
  screenedOut?: number;
  /** deleted by age before they were sorted */
  expired?: number;
};

export type RequestCounts = { reviewed?: number; fits?: number; maybe?: number; no?: number };

function nothingToAdd(add: Record<string, number | undefined>): boolean {
  return Object.values(add).every((n) => !n);
}

/** Adds to the counts of a source for a day. Takes a database handle or a transaction. */
export async function countForSource(tx: Writer, roomId: number, day: string, sourceId: number, add: SourceCounts): Promise<void> {
  await countForSources(tx, day, [{ ...add, roomId, sourceId }]);
}

/** What to add for one source; `countForSources` takes many of them at once. */
export type SourceDay = SourceCounts & { roomId: number; sourceId: number };

/** Adds to the counts of many sources for a day, in one statement. Takes a database handle or a transaction. */
export async function countForSources(tx: Writer, day: string, rows: readonly SourceDay[]): Promise<void> {
  const values = rows
    .filter(({ received, repeats, dropped, screenedOut, expired }) => !nothingToAdd({ received, repeats, dropped, screenedOut, expired }))
    .map(({ roomId, sourceId, received = 0, repeats = 0, dropped = 0, screenedOut = 0, expired = 0 }) => ({
      roomId,
      day,
      sourceId,
      received,
      repeats,
      dropped,
      screenedOut,
      expired,
    }));
  if (values.length === 0) return;
  const t = searchDailySources;
  await tx
    .insert(t)
    .values(values)
    .onConflictDoUpdate({
      target: [t.roomId, t.day, t.sourceId],
      // `excluded` is the row being inserted: each row adds its own numbers.
      set: {
        received: sql`${t.received} + excluded."received"`,
        repeats: sql`${t.repeats} + excluded."repeats"`,
        dropped: sql`${t.dropped} + excluded."dropped"`,
        screenedOut: sql`${t.screenedOut} + excluded."screenedOut"`,
        expired: sql`${t.expired} + excluded."expired"`,
      },
    });
}

/** Adds to the counts of a request's detailed reviews for a day and a source. */
export async function countForRequest(
  tx: Writer,
  roomId: number,
  day: string,
  sourceId: number,
  requestId: number,
  add: RequestCounts,
): Promise<void> {
  if (nothingToAdd(add)) return;
  const t = searchDailyRequests;
  const { reviewed = 0, fits = 0, maybe = 0, no = 0 } = add;
  await tx
    .insert(t)
    .values({ roomId, day, sourceId, requestId, reviewed, fits, maybe, no })
    .onConflictDoUpdate({
      target: [t.roomId, t.day, t.sourceId, t.requestId],
      set: {
        reviewed: sql`${t.reviewed} + ${reviewed}`,
        fits: sql`${t.fits} + ${fits}`,
        maybe: sql`${t.maybe} + ${maybe}`,
        no: sql`${t.no} + ${no}`,
      },
    });
}
