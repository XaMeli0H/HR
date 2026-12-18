import { asc, gte, lt } from 'drizzle-orm';
import type { BaseDb } from '@/db';
import { pageTimings, type PageTimingKind } from '@/db/schema';

/** Measurements are kept this long. */
export const KEEP_DAYS = 30;
/** A page that took longer than this was probably left in a background tab: not counted. */
export const MAX_MS = 60_000;
/** Above this a page is "slow" on the speed screen, above the second "very slow". */
export const SLOW_MS = 1_000;
export const VERY_SLOW_MS = 3_000;

const DAY = 86_400_000;
/** Query keys that choose a different page, not a filter of the same one. */
const PAGE_KEYS = ['tab'];

/**
 * The page pattern of an address: numbers become `[id]`, filters are dropped, a report tab
 * stays. Null for anything that is not a page of the app.
 */
export function routeOf(address: string): string | null {
  let url: URL;
  try {
    url = new URL(address, 'http://app.local');
  } catch {
    return null;
  }
  if (url.origin !== 'http://app.local') return null;
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (path.startsWith('/api/') || path.startsWith('/_next/') || path.length > 120) return null;
  const pattern = path
    .split('/')
    .map((part) => (/^\d+$/.test(part) ? '[id]' : part))
    .join('/');
  if (!/^\/[\w\-/[\]]*$/.test(pattern)) return null;
  const kept = PAGE_KEYS.flatMap((key) => {
    const value = url.searchParams.get(key);
    return value && /^[\w-]{1,30}$/.test(value) ? [`${key}=${value}`] : [];
  });
  return kept.length ? `${pattern}?${kept.join('&')}` : pattern;
}

export type TimingInput = { address: string; kind: PageTimingKind; ms: number };

/** Stores one measurement; false when it is not a page or the time is not believable. Drops old ones. */
export async function recordTiming(db: BaseDb, input: TimingInput, now = Date.now()): Promise<boolean> {
  const route = routeOf(input.address);
  const ms = Math.round(input.ms);
  if (!route || !Number.isFinite(ms) || ms < 0 || ms > MAX_MS) return false;
  await db.insert(pageTimings).values({ at: now, route, kind: input.kind, ms });
  await db.delete(pageTimings).where(lt(pageTimings.at, now - KEEP_DAYS * DAY));
  return true;
}

export type RouteSpeed = {
  route: string;
  kind: PageTimingKind;
  count: number;
  /** half of the openings were faster than this */
  median: number;
  /** 9 of 10 openings were faster than this */
  p90: number;
  max: number;
  /** when it was opened last (ms) */
  lastAt: number;
};

/** Value below which `share` of the sorted values lie (nearest rank). */
function percentile(sorted: number[], share: number): number {
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)];
}

/** Every page opened in the last `days` days, the slowest (by p90) first. */
export async function speedByRoute(db: BaseDb, days: number, now = Date.now()): Promise<RouteSpeed[]> {
  const rows = await db
    .select({ route: pageTimings.route, kind: pageTimings.kind, ms: pageTimings.ms, at: pageTimings.at })
    .from(pageTimings)
    .where(gte(pageTimings.at, now - days * DAY))
    .orderBy(asc(pageTimings.ms));
  const groups = new Map<string, { route: string; kind: PageTimingKind; values: number[]; lastAt: number }>();
  for (const row of rows) {
    const key = `${row.kind} ${row.route}`;
    const group = groups.get(key) ?? { route: row.route, kind: row.kind, values: [], lastAt: 0 };
    group.values.push(row.ms);
    group.lastAt = Math.max(group.lastAt, row.at);
    groups.set(key, group);
  }
  return [...groups.values()]
    .map(({ route, kind, values, lastAt }) => ({
      route,
      kind,
      count: values.length,
      median: percentile(values, 0.5),
      p90: percentile(values, 0.9),
      max: values[values.length - 1],
      lastAt,
    }))
    .sort((a, b) => b.p90 - a.p90 || a.route.localeCompare(b.route));
}
