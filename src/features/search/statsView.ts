/* What the «totals» screen shows: shares, weeks, money and order. Pure, no server imports. */

import { DAY_MS, MICRO_PER_USD } from './const';
import type { WeekStats } from './stats';
import type { SearchRequestState } from './types';

/** A share of fewer ratings than this says nothing yet: it is shown muted. */
export const FEW_RATINGS = 5;

export type GoodShare = { percent: number; good: number; total: number; few: boolean };

/** How many of the rated were good; null when nothing was rated. */
export function goodShare(good: number, bad: number): GoodShare | null {
  const total = good + bad;
  if (total === 0) return null;
  // All and nothing are said only when they are true: 199 of 200 is not 100 %.
  const rounded = Math.round((good / total) * 100);
  const percent = good === total ? 100 : good === 0 ? 0 : Math.min(99, Math.max(1, rounded));
  return { percent, good, total, few: total < FEW_RATINGS };
}

const isRated = (w: WeekStats) => w.fitsGood + w.fitsBad + w.maybeGood + w.maybeBad + w.rescued > 0;

/**
 * The weeks of the table, the newest first, from the one of the first rating on: empty rows
 * from before the search was in use say nothing. The list comes the oldest first.
 */
export function shownWeeks(weeks: readonly WeekStats[]): WeekStats[] {
  const first = weeks.findIndex(isRated);
  return first === -1 ? [] : weeks.slice(first).reverse();
}

/** Monday to Sunday of the week that starts on `week` (`YYYY-MM-DD`), in UTC as it was counted. */
export function weekRange(week: string, locale: string): string {
  const monday = Date.parse(week);
  const range = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).formatRange(
    monday,
    monday + 6 * DAY_MS,
  );
  // A narrow column may wrap after the dash only, never inside a date.
  return range.replace(/\s/g, '\u00a0').replace('–\u00a0', '– ');
}

/** `YYYY-MM` in words. Put together from the parts: Russian would add «г.» after the year. */
export function monthName(month: string, locale: string): string {
  const parts = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).formatToParts(
    Date.parse(`${month}-01`),
  );
  const part = (type: 'month' | 'year') => parts.find((p) => p.type === type)?.value;
  return `${part('month')} ${part('year')}`;
}

/** How full the month's limit is, in whole percents up to 100; null without a limit. */
export function spendShare(total: number, limitUsd: number | null): number | null {
  if (limitUsd === null) return null;
  // Nothing is left of a zero limit.
  if (limitUsd <= 0) return 100;
  const limit = limitUsd * MICRO_PER_USD;
  if (total >= limit) return 100;
  if (total <= 0) return 0;
  // Rounded as the amount beside it is, but full only when the limit is and empty only when nothing is spent.
  return Math.min(99, Math.max(1, Math.round((total * 100) / limit)));
}

/** More than the limit is spent, e.g. the host has lowered it since: the full bar alone would not say so. */
export function isOverLimit(total: number, limitUsd: number | null): boolean {
  return limitUsd !== null && total > limitUsd * MICRO_PER_USD;
}

const STATE_ORDER: Record<SearchRequestState, number> = { active: 0, paused: 1, archived: 2 };

/** The working requests first, the archived last; inside a state the order stays. */
export function sortRequests<T extends { state: SearchRequestState }>(requests: readonly T[]): T[] {
  return [...requests].sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state]);
}
