import { today } from '@/lib/dates';

/** Earliest start or end date of a placement; a typo in the year is caught by these bounds. */
export const EARLIEST_PLACEMENT_DATE = '2000-01-01';

/** The same day two years ahead (2028-02-29 → 2030-02-29, still fine for comparing). */
export function latestPlacementDate(): string {
  const now = today();
  return `${Number(now.slice(0, 4)) + 2}${now.slice(4)}`;
}

export function isPlacementDateInRange(date: string): boolean {
  return date >= EARLIEST_PLACEMENT_DATE && date <= latestPlacementDate();
}
