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

/* Display formats: the same on every interface language. Display only; stored values are unchanged. */

/** `2026-11-05` → `05.11.2026`; anything else is returned unchanged. */
export function formatDate(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : date;
}

/** `2026-11` → `11.2026`; anything else is returned unchanged. */
export function formatPeriod(period: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  return m ? `${m[2]}.${m[1]}` : period;
}

const PARTS_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: APP_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function partsOf(ms: number): Record<string, string> {
  const parts: Record<string, string> = {};
  for (const p of PARTS_FORMAT.formatToParts(new Date(ms))) parts[p.type] = p.value;
  return parts;
}

// Server components only: in a client bundle HR_TIME_ZONE is undefined, so the default zone would be used silently (hydration mismatch).
/** A timestamp as `25.11.2026` in APP_TIME_ZONE. */
export function formatDay(ms: number): string {
  const p = partsOf(ms);
  return `${p.day}.${p.month}.${p.year}`;
}

// Server components only: in a client bundle HR_TIME_ZONE is undefined, so the default zone would be used silently (hydration mismatch).
/** A timestamp as `25.11.2026 14:30` (24-hour) in APP_TIME_ZONE. */
export function formatDateTime(ms: number): string {
  const p = partsOf(ms);
  return `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}`;
}

/** A timestamp as a `YYYY-MM-DD` date in APP_TIME_ZONE (same zone as `today()`). */
export function dayOf(ms: number): string {
  const p = partsOf(ms);
  return `${p.year}-${p.month}-${p.day}`;
}

/** The timestamp of 12:00 on the calendar day `date` (`YYYY-MM-DD`) in APP_TIME_ZONE, whatever the zone's offset (and DST) on that day. */
export function middayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const wanted = Date.UTC(y, m - 1, d, 12);
  // The zone's wall clock at an instant, read as if it were UTC; the difference is the offset.
  const wallClock = (ms: number) => {
    const p = partsOf(ms);
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
  };
  let guess = wanted - (wallClock(wanted) - wanted);
  // A second pass settles a guess that landed on the other side of a DST switch.
  guess = wanted - (wallClock(guess) - guess);
  return guess;
}

/** The timestamp of `time` (`HH:mm`) on the calendar day `date` (`YYYY-MM-DD`) in APP_TIME_ZONE. */
export function wallTimeToMs(date: string, time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  const [y, m, d] = date.split('-').map(Number);
  const wanted = Date.UTC(y, m - 1, d, hours, minutes);
  return middayOf(date) + (wanted - Date.UTC(y, m - 1, d, 12));
}

/** A timestamp as `HH:mm` (24-hour) in APP_TIME_ZONE. */
export function timeOf(ms: number): string {
  const p = partsOf(ms);
  return `${p.hour}:${p.minute}`;
}

/** Current wall-clock time `HH:MM` in the app time zone. */
export function nowTime(): string {
  return timeOf(Date.now());
}
