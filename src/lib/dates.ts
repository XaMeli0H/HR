/** Dates are `YYYY-MM-DD` strings, periods are `YYYY-MM` strings. */

const DAY_MS = 86_400_000;

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

const DEFAULT_TIME_ZONE = 'Europe/Chisinau';

/** The zone named by `value` when the runtime knows it; otherwise the default, with one warning. */
export function resolveTimeZone(value: string | undefined): string {
  if (!value) return DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: value });
    return value;
  } catch {
    console.warn(`HR_TIME_ZONE="${value}" is not a known time zone; using ${DEFAULT_TIME_ZONE}.`);
    return DEFAULT_TIME_ZONE;
  }
}

/**
 * The agency works in Moldova: every "today" and every displayed timestamp uses
 * this zone, whatever the host's zone is. Override with env HR_TIME_ZONE
 * (checked once here, so a typo cannot break every page).
 */
export const APP_TIME_ZONE = resolveTimeZone(process.env.HR_TIME_ZONE);

/** Today's date in APP_TIME_ZONE. */
export function today(): string {
  // en-CA formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function toUtcMs(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function addMonths(period: string, n: number): string {
  const [y, m] = period.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${pad(Math.floor(total / 12), 4)}-${pad((total % 12) + 1)}`;
}

export function comparePeriods(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
