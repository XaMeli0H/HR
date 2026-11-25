/** Rows per page of every list that grows with the number of people. */
export const PAGE_SIZE = 50;

export type Paginated<T> = { rows: T[]; total: number; page: number; pageCount: number };

/**
 * One page of `rows` (1-based). The page is clamped to the valid range: below 1
 * or not a number gives the first page, beyond the end gives the last one. Empty
 * input is one empty page.
 */
export function paginate<T>(rows: T[], page: number, pageSize: number = PAGE_SIZE): Paginated<T> {
  const total = rows.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const wanted = Number.isFinite(page) ? Math.floor(page) : 1;
  const current = Math.min(Math.max(1, wanted), pageCount);
  const start = (current - 1) * pageSize;
  return { rows: rows.slice(start, start + pageSize), total, page: current, pageCount };
}
