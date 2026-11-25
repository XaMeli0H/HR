import { describe, expect, it } from 'vitest';
import { PAGE_SIZE, paginate } from './paginate';

const rows = Array.from({ length: 120 }, (_, i) => i + 1);

describe('paginate', () => {
  it('uses pages of 50 by default', () => {
    expect(PAGE_SIZE).toBe(50);
  });

  it('returns the first page', () => {
    const p = paginate(rows, 1, 50);
    expect(p.rows).toEqual(rows.slice(0, 50));
    expect(p).toMatchObject({ total: 120, page: 1, pageCount: 3 });
  });

  it('returns a middle page', () => {
    const p = paginate(rows, 2, 50);
    expect(p.rows[0]).toBe(51);
    expect(p.rows).toHaveLength(50);
    expect(p.page).toBe(2);
  });

  it('returns a partial last page', () => {
    const p = paginate(rows, 3, 50);
    expect(p.rows).toEqual(rows.slice(100));
    expect(p).toMatchObject({ total: 120, page: 3, pageCount: 3 });
  });

  it('clamps a page beyond the range to the last one, and nonsense to the first', () => {
    expect(paginate(rows, 9, 50)).toMatchObject({ page: 3, rows: rows.slice(100) });
    expect(paginate(rows, 0, 50).page).toBe(1);
    expect(paginate(rows, -4, 50).page).toBe(1);
    expect(paginate(rows, Number.NaN, 50).page).toBe(1);
    expect(paginate(rows, 2.7, 50).page).toBe(2);
  });

  it('handles empty input as one empty page', () => {
    expect(paginate([], 5, 50)).toEqual({ rows: [], total: 0, page: 1, pageCount: 1 });
  });

  it('an exact multiple has no empty trailing page', () => {
    expect(paginate(rows.slice(0, 100), 3, 50)).toMatchObject({ page: 2, pageCount: 2 });
  });
});
