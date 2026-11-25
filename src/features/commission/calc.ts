import { addMonths, comparePeriods, monthOf } from '@/lib/dates';

/**
 * Commission months (`YYYY-MM`) of a placement: from the month of `startDate`
 * (counted as a full month) through the earliest of `upTo`, the month of
 * `endDate` and the last month of the term (start + `commissionMonths` − 1).
 * Empty when that limit is before the start month.
 */
export function accrualPeriods(
  startDate: string,
  endDate: string | null,
  commissionMonths: number | null,
  upTo: string,
): string[] {
  const first = monthOf(startDate);
  const limits = [upTo];
  if (endDate) limits.push(monthOf(endDate));
  if (commissionMonths != null) limits.push(addMonths(first, commissionMonths - 1));
  const last = limits.reduce((a, b) => (comparePeriods(a, b) <= 0 ? a : b));

  const periods: string[] = [];
  for (let period = first; comparePeriods(period, last) <= 0; period = addMonths(period, 1)) periods.push(period);
  return periods;
}
