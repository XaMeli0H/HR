import { and, desc, eq, gte, inArray, isNotNull, lt, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { Db } from '@/db';
import {
  searchDailyRequests,
  searchDailySources,
  searchMatches,
  searchRequests,
  searchSources,
  searchUsage,
} from '@/db/schema';
import { DAY_MS } from './const';
import { getSearchSettings } from './settings';
import { utcDay, utcMonth } from './time';
import type { SearchRequestKind, SearchRequestState, SearchSourceKind } from './types';

/*
 * The numbers of the search: what the requests and the sources bring, whether the sorting
 * gets better with time and what it costs. The database does the summing; each "many"
 * table is summed by its own query, as joining two of them would multiply the numbers.
 */

export type SearchSpend = {
  /** `YYYY-MM`, UTC */
  month: string;
  parse: number;
  screen: number;
  review: number;
  /** the sum of the three, in millionths of a US dollar, reservations included */
  total: number;
  limitUsd: number | null;
};
export type RequestStats = {
  id: number;
  title: string;
  kind: SearchRequestKind;
  state: SearchRequestState;
  reviewed: number;
  fits: number;
  maybe: number;
  no: number;
  /** rated by people */
  good: number;
  bad: number;
  /** of the good ones: the program had turned them down, a person took them back */
  rescued: number;
  /** what the detailed reviews of this request cost, whole life: screening and parsing carry no request */
  costMicroUsd: number;
};
export type SourceStats = {
  id: number;
  title: string;
  url: string | null;
  kind: SearchSourceKind;
  received: number;
  repeats: number;
  dropped: number;
  screenedOut: number;
  expired: number;
  /** `fits` and `maybe`, over all requests */
  findings: number;
};
export type WeekStats = {
  /** the Monday, `YYYY-MM-DD`, UTC */
  week: string;
  fitsGood: number;
  fitsBad: number;
  maybeGood: number;
  maybeBad: number;
  rescued: number;
};
export type SearchStats = { spend: SearchSpend; requests: RequestStats[]; sources: SourceStats[]; weeks: WeekStats[] };

export const STATS_WEEKS = 8;

const WEEK_MS = 7 * DAY_MS;

const total = (value: AnyColumn | SQL) =>
  sql<number>`COALESCE(SUM(${value}), 0)`;
const countWhere = (condition: SQL) => sql<number>`COALESCE(SUM(CASE WHEN ${condition} THEN 1 ELSE 0 END), 0)`;

/** A good pair the program had not offered: found by hand or turned down by the review. */
const RESCUED = sql`${searchMatches.rating} = 'good' AND (${searchMatches.reason} = 'manual' OR ${searchMatches.verdict} = 'no')`;

/** A pair the program offered by itself, with the given verdict and rating. */
const offered = (verdict: 'fits' | 'maybe', rating: 'good' | 'bad') =>
  sql`${searchMatches.reason} = 'screen' AND ${searchMatches.verdict} = ${verdict} AND ${searchMatches.rating} = ${rating}`;

const ZERO_REQUEST = { reviewed: 0, fits: 0, maybe: 0, no: 0 };
const ZERO_RATINGS = { good: 0, bad: 0, rescued: 0 };
const ZERO_SOURCE = { received: 0, repeats: 0, dropped: 0, screenedOut: 0, expired: 0 };
const ZERO_WEEK = { fitsGood: 0, fitsBad: 0, maybeGood: 0, maybeBad: 0, rescued: 0 };

/** What the room spent or set aside this month, by step, and its limit. */
export async function searchSpend(db: Db, now: number): Promise<SearchSpend> {
  const month = utcMonth(now);
  const [rows, settings] = await Promise.all([
    db
      .select({ step: searchUsage.step, cost: total(searchUsage.costMicroUsd) })
      .from(searchUsage)
      .where(and(eq(searchUsage.roomId, db.roomId), eq(searchUsage.month, month)))
      .groupBy(searchUsage.step),
    getSearchSettings(db),
  ]);
  const steps = { parse: 0, screen: 0, review: 0 };
  for (const row of rows) steps[row.step] = row.cost;
  return {
    month,
    ...steps,
    total: steps.parse + steps.screen + steps.review,
    limitUsd: settings.monthlyLimitUsd,
  };
}

/** All requests of the room, the live ones first, with their numbers over their whole life. */
async function requestStats(db: Db): Promise<RequestStats[]> {
  const daily = searchDailyRequests;
  const matches = searchMatches;
  const [requests, reviews, ratings, costs] = await Promise.all([
    db
      .select({
        id: searchRequests.id,
        title: searchRequests.title,
        kind: searchRequests.kind,
        state: searchRequests.state,
      })
      .from(searchRequests)
      .where(eq(searchRequests.roomId, db.roomId))
      .orderBy(sql`CASE ${searchRequests.state} WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END`, desc(searchRequests.id)),
    db
      .select({
        requestId: daily.requestId,
        reviewed: total(daily.reviewed),
        fits: total(daily.fits),
        maybe: total(daily.maybe),
        no: total(daily.no),
      })
      .from(daily)
      .where(eq(daily.roomId, db.roomId))
      .groupBy(daily.requestId),
    db
      .select({
        requestId: matches.requestId,
        good: countWhere(sql`${matches.rating} = 'good'`),
        bad: countWhere(sql`${matches.rating} = 'bad'`),
        rescued: countWhere(RESCUED),
      })
      .from(matches)
      .where(and(eq(matches.roomId, db.roomId), inArray(matches.rating, ['good', 'bad'])))
      .groupBy(matches.requestId),
    db
      .select({ requestId: searchUsage.requestId, cost: total(searchUsage.costMicroUsd) })
      .from(searchUsage)
      .where(and(eq(searchUsage.roomId, db.roomId), isNotNull(searchUsage.requestId)))
      .groupBy(searchUsage.requestId),
  ]);

  const reviewsOf = new Map(reviews.map(({ requestId, ...counts }) => [requestId, counts]));
  const ratingsOf = new Map(ratings.map(({ requestId, ...counts }) => [requestId, counts]));
  const costOf = new Map(costs.map((row) => [row.requestId, row.cost]));
  return requests.map((request) => ({
    ...request,
    ...(reviewsOf.get(request.id) ?? ZERO_REQUEST),
    ...(ratingsOf.get(request.id) ?? ZERO_RATINGS),
    costMicroUsd: costOf.get(request.id) ?? 0,
  }));
}

/** All sources of the room, the busiest first, with their numbers over their whole life. */
export async function sourceStats(db: Db): Promise<SourceStats[]> {
  const came = searchDailySources;
  const reviews = searchDailyRequests;
  const [sources, counts, findings] = await Promise.all([
    db
      .select({ id: searchSources.id, title: searchSources.title, url: searchSources.url, kind: searchSources.kind })
      .from(searchSources)
      .where(eq(searchSources.roomId, db.roomId)),
    db
      .select({
        sourceId: came.sourceId,
        received: total(came.received),
        repeats: total(came.repeats),
        dropped: total(came.dropped),
        screenedOut: total(came.screenedOut),
        expired: total(came.expired),
      })
      .from(came)
      .where(eq(came.roomId, db.roomId))
      .groupBy(came.sourceId),
    db
      .select({ sourceId: reviews.sourceId, findings: total(sql`${reviews.fits} + ${reviews.maybe}`) })
      .from(reviews)
      .where(eq(reviews.roomId, db.roomId))
      .groupBy(reviews.sourceId),
  ]);

  const countsOf = new Map(counts.map(({ sourceId, ...numbers }) => [sourceId, numbers]));
  const findingsOf = new Map(findings.map((row) => [row.sourceId, row.findings]));
  return sources
    .map((source) => ({
      ...source,
      ...(countsOf.get(source.id) ?? ZERO_SOURCE),
      findings: findingsOf.get(source.id) ?? 0,
    }))
    .sort((a, b) => b.received - a.received || a.title.localeCompare(b.title) || a.id - b.id);
}

/** The Monday 00:00 UTC of the week of `ms`. */
function weekStart(ms: number): number {
  const day = Math.floor(ms / DAY_MS) * DAY_MS;
  // getUTCDay counts from Sunday
  return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS;
}

/** The ratings of the last `STATS_WEEKS` weeks by the week they were given, the oldest first. */
async function weekStats(db: Db, now: number): Promise<WeekStats[]> {
  const matches = searchMatches;
  const first = weekStart(now) - (STATS_WEEKS - 1) * WEEK_MS;
  const day = sql<string>`date(${matches.ratedAt} / 1000, 'unixepoch')`;
  const days = await db
    .select({
      day,
      fitsGood: countWhere(offered('fits', 'good')),
      fitsBad: countWhere(offered('fits', 'bad')),
      maybeGood: countWhere(offered('maybe', 'good')),
      maybeBad: countWhere(offered('maybe', 'bad')),
      rescued: countWhere(RESCUED),
    })
    .from(matches)
    .where(
      and(
        eq(matches.roomId, db.roomId),
        inArray(matches.rating, ['good', 'bad']),
        gte(matches.ratedAt, first),
        lt(matches.ratedAt, first + STATS_WEEKS * WEEK_MS),
      ),
    )
    .groupBy(sql`1`);

  const weeks = Array.from({ length: STATS_WEEKS }, (_, i) => ({ week: utcDay(first + i * WEEK_MS), ...ZERO_WEEK }));
  for (const row of days) {
    const week = weeks[Math.floor((Date.parse(row.day) - first) / WEEK_MS)];
    week.fitsGood += row.fitsGood;
    week.fitsBad += row.fitsBad;
    week.maybeGood += row.maybeGood;
    week.maybeBad += row.maybeBad;
    week.rescued += row.rescued;
  }
  return weeks;
}

/** Everything the «totals» screen shows. */
export async function searchStats(db: Db, now: number): Promise<SearchStats> {
  const [spend, requests, sources, weeks] = await Promise.all([
    searchSpend(db, now),
    requestStats(db),
    sourceStats(db),
    weekStats(db, now),
  ]);
  return { spend, requests, sources, weeks };
}
