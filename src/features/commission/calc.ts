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

/**
 * Whether `period` lies in the commission range of a placement (the same range
 * as accrualPeriods without an upTo limit). False without a start date.
 */
export function isAccrualPeriod(
  period: string,
  startDate: string | null,
  endDate: string | null,
  commissionMonths: number | null,
): boolean {
  if (!startDate) return false;
  const first = monthOf(startDate);
  if (comparePeriods(period, first) < 0) return false;
  if (endDate && comparePeriods(period, monthOf(endDate)) > 0) return false;
  if (commissionMonths != null && comparePeriods(period, addMonths(first, commissionMonths - 1)) > 0) return false;
  return true;
}
