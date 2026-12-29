import { LIMIT_STOP_MICRO_USD, LIMIT_WARN_SHARE, MICRO_PER_USD } from './const';

/** Millionths of a dollar as money in the person's language, e.g. `$12.34`. */
export function formatUsd(microUsd: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' }).format(microUsd / MICRO_PER_USD);
}

/** Where the month's spending stands against the limit. */
export type LimitState = 'ok' | 'near' | 'reached';

export function limitState(spentMicroUsd: number, monthlyLimitUsd: number | null): LimitState {
  if (monthlyLimitUsd === null) return 'ok';
  const limit = monthlyLimitUsd * MICRO_PER_USD;
  // The review stops before the limit is spent in full: the next AI call has to fit in what is left.
  if (limit - spentMicroUsd < LIMIT_STOP_MICRO_USD) return 'reached';
  return spentMicroUsd >= LIMIT_WARN_SHARE * limit ? 'near' : 'ok';
}
