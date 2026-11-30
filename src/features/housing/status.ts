/*
 * Bed status on a date, computed from stays, bookings and blocks — never stored. Pure
 * functions: the dashboard, the property plan, the search and the reports all use these,
 * so they cannot disagree.
 *
 * Intervals are half-open [from, to): `to` is the first day the bed is free again
 * (the check-out day, the booking end, the block end). A null `to` means open-ended.
 */

export const BED_STATUSES = ['occupied', 'soon_free', 'reserved', 'free', 'unavailable'] as const;
export type BedStatus = (typeof BED_STATUSES)[number];

/** The horizons offered for "soon free"; the room setting picks the default. */
export const SOON_DAYS_CHOICES = [7, 14, 30, 60, 90] as const;
export const DEFAULT_SOON_DAYS = 30;

export type StayLike = {
  id: number;
  bedId: number;
  checkInDate: string;
  plannedCheckOutDate: string | null;
  actualCheckOutDate: string | null;
};
export type BookingLike = {
  id: number;
  bedId: number;
  fromDate: string;
  toDate: string | null;
  status: 'active' | 'checked_in' | 'cancelled';
};
export type BlockLike = { id: number; bedId: number; fromDate: string; toDate: string | null };

const DAY_MS = 86_400_000;

function utc(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function addDays(date: string, n: number): string {
  return new Date(utc(date) + n * DAY_MS).toISOString().slice(0, 10);
}

export function daysFrom(from: string, to: string): number {
  return Math.round((utc(to) - utc(from)) / DAY_MS);
}

/** Do [a0, a1) and [b0, b1) share a day? null ends are open. */
export function overlaps(a0: string, a1: string | null, b0: string, b1: string | null): boolean {
  return (b1 === null || a0 < b1) && (a1 === null || b0 < a1);
}

/**
 * The day a stay stops holding the bed: the actual check-out, else the planned one, else
 * never (null). Given `today`, a stay still open after its planned date (the person has not
 * left yet) holds the bed through today: nobody else can be put there until it is ended.
 */
export function stayEnd(
  stay: Pick<StayLike, 'plannedCheckOutDate' | 'actualCheckOutDate'>,
  today?: string,
): string | null {
  if (stay.actualCheckOutDate !== null) return stay.actualCheckOutDate;
  const planned = stay.plannedCheckOutDate;
  if (planned === null) return null;
  return today !== undefined && planned <= today ? addDays(today, 1) : planned;
}

/** Open and past its planned check-out on `today`. */
export function isOverdue(stay: Pick<StayLike, 'plannedCheckOutDate' | 'actualCheckOutDate'>, today: string): boolean {
  return stay.actualCheckOutDate === null && stay.plannedCheckOutDate !== null && stay.plannedCheckOutDate <= today;
}

export function stayCovers(stay: StayLike, date: string, today?: string): boolean {
  const end = stayEnd(stay, today);
  return stay.checkInDate <= date && (end === null || date < end);
}

export function isOpenBooking(b: BookingLike): boolean {
  return b.status === 'active';
}

export type BedState<
  S extends StayLike = StayLike,
  B extends BookingLike = BookingLike,
  K extends BlockLike = BlockLike,
> = {
  status: BedStatus;
  /** the stay holding the bed on the date */
  stay: S | null;
  /** the earliest open booking that covers the date or starts after it */
  nextBooking: B | null;
  block: K | null;
  /** the stay on the bed is past its planned check-out and not ended */
  overdue: boolean;
};

/**
 * The status of one bed on `date`. `soonDays`: a stay whose planned (not yet actual)
 * check-out falls within (date, date + soonDays] is "soon free". A bed can be soon free and
 * have its next booking at the same time — `nextBooking` carries that. `today`: see `stayEnd`.
 */
export function bedState<S extends StayLike, B extends BookingLike, K extends BlockLike>(
  date: string,
  soonDays: number,
  stays: readonly S[],
  bookings: readonly B[],
  blocks: readonly K[],
  today?: string,
): BedState<S, B, K> {
  const block = blocks.find((b) => overlaps(b.fromDate, b.toDate, date, addDays(date, 1))) ?? null;
  const stay = stays.find((s) => stayCovers(s, date, today)) ?? null;
  const overdue = stay !== null && today !== undefined && isOverdue(stay, today);
  const nextBooking =
    bookings
      .filter((b) => isOpenBooking(b) && (b.toDate === null || date < b.toDate))
      .sort((a, b) => (a.fromDate < b.fromDate ? -1 : a.fromDate > b.fromDate ? 1 : a.id - b.id))[0] ?? null;

  let status: BedStatus;
  if (block && !stay) status = 'unavailable';
  else if (stay) {
    const planned = stay.actualCheckOutDate === null ? stay.plannedCheckOutDate : null;
    status = !overdue && planned !== null && daysFrom(date, planned) <= soonDays ? 'soon_free' : 'occupied';
  } else if (nextBooking) status = 'reserved';
  else status = 'free';
  return { status, stay, nextBooking, block, overdue };
}

/** Group rows by `bedId` once, for computing many beds. */
export function byBed<T extends { bedId: number }>(rows: readonly T[]): Map<number, T[]> {
  const map = new Map<number, T[]>();
  for (const row of rows) {
    const list = map.get(row.bedId);
    if (list) list.push(row);
    else map.set(row.bedId, [row]);
  }
  return map;
}

export type StatusCounts = Record<BedStatus, number> & { total: number };

export function emptyCounts(): StatusCounts {
  return { total: 0, occupied: 0, soon_free: 0, reserved: 0, free: 0, unavailable: 0 };
}

export function addCount(counts: StatusCounts, status: BedStatus): void {
  counts.total += 1;
  counts[status] += 1;
}

export type Conflict = { kind: 'stay'; id: number } | { kind: 'booking'; id: number } | { kind: 'block'; id: number };

/**
 * The first stay, open booking or block of a bed overlapping [from, to), or null when the
 * bed is free for the whole period. `opts.stayId` / `opts.bookingId`: the row being changed
 * does not clash with itself; `opts.today`: see `stayEnd`.
 */
export function firstConflict(
  from: string,
  to: string | null,
  stays: readonly StayLike[],
  bookings: readonly BookingLike[],
  blocks: readonly BlockLike[],
  opts: { stayId?: number; bookingId?: number; today?: string } = {},
): Conflict | null {
  for (const s of stays) {
    if (s.id !== opts.stayId && overlaps(s.checkInDate, stayEnd(s, opts.today), from, to)) {
      return { kind: 'stay', id: s.id };
    }
  }
  for (const b of bookings) {
    if (b.id !== opts.bookingId && isOpenBooking(b) && overlaps(b.fromDate, b.toDate, from, to)) {
      return { kind: 'booking', id: b.id };
    }
  }
  for (const k of blocks) if (overlaps(k.fromDate, k.toDate, from, to)) return { kind: 'block', id: k.id };
  return null;
}
