import type { Db } from '@/db';
import { housingToday } from './clock';
import { loadBeds, type BedRow } from './queries';
import { addDays, byBed, daysFrom, isOverdue, stayEnd } from './status';

/*
 * The timeline: one row per bed, bars for stays, bookings and blocks clipped to the window
 * [from, to). Positions are in days from `from`, so the page only scales them.
 */

export type BarKind = 'stay' | 'booking' | 'block';
export type Bar = {
  kind: BarKind;
  id: number;
  /** first day shown, days from the window start */
  start: number;
  /** days shown */
  length: number;
  label: string;
  /** the real dates, not clipped; null end = open-ended */
  fromDate: string;
  toDate: string | null;
  /** starts before / goes on after the window */
  cutStart: boolean;
  cutEnd: boolean;
  overdue: boolean;
  candidateId: number | null;
};
export type TimelineRow = BedRow & { bars: Bar[] };

/** Clips [a, b) to the window; null when they do not meet. */
export function clip(from: string, to: string, a: string, b: string | null) {
  const s = a > from ? a : from;
  const e = b === null || b > to ? to : b;
  if (s >= e) return null;
  return { start: daysFrom(from, s), length: daysFrom(s, e), cutStart: a < from, cutEnd: b === null || b > to };
}

export async function housingTimeline(
  db: Db,
  from: string,
  days: number,
  where: { locationId?: number; propertyId?: number } = {},
): Promise<{ from: string; to: string; days: number; today: string; rows: TimelineRow[] }> {
  const to = addDays(from, days);
  const today = housingToday();
  const { beds, stays, bookings, blocks } = await loadBeds(db, from, where);
  const s = byBed(stays);
  const b = byBed(bookings);
  const k = byBed(blocks);
  const rows = beds.map((bed): TimelineRow => {
    const bars: Bar[] = [];
    for (const st of s.get(bed.bedId) ?? []) {
      const c = clip(from, to, st.checkInDate, stayEnd(st, today));
      if (!c) continue;
      bars.push({
        kind: 'stay',
        id: st.id,
        ...c,
        label: st.candidateName,
        fromDate: st.checkInDate,
        toDate: st.actualCheckOutDate ?? st.plannedCheckOutDate,
        overdue: isOverdue(st, today),
        candidateId: st.candidateId,
      });
    }
    for (const bk of b.get(bed.bedId) ?? []) {
      const c = clip(from, to, bk.fromDate, bk.toDate);
      if (!c) continue;
      bars.push({
        kind: 'booking',
        id: bk.id,
        ...c,
        label: bk.name,
        fromDate: bk.fromDate,
        toDate: bk.toDate,
        overdue: false,
        candidateId: bk.candidateId,
      });
    }
    for (const bl of k.get(bed.bedId) ?? []) {
      const c = clip(from, to, bl.fromDate, bl.toDate);
      if (!c) continue;
      bars.push({
        kind: 'block',
        id: bl.id,
        ...c,
        label: bl.reason,
        fromDate: bl.fromDate,
        toDate: bl.toDate,
        overdue: false,
        candidateId: null,
      });
    }
    bars.sort((x, y) => x.start - y.start);
    return { ...bed, bars };
  });
  return { from, to, days, today, rows };
}
