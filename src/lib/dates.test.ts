import { describe, expect, it } from 'vitest';
import { addMonths, comparePeriods, daysBetween, monthOf, today } from './dates';

describe('dates', () => {
  it('returns today as YYYY-MM-DD', () => {
    expect(today()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('counts days between dates', () => {
    expect(daysBetween('2026-11-24', '2026-12-01')).toBe(7);
    expect(daysBetween('2026-12-01', '2026-11-24')).toBe(-7);
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
  });

  it('takes the month of a date', () => {
    expect(monthOf('2026-01-31')).toBe('2026-01');
  });

  it('adds months to a period across years', () => {
    expect(addMonths('2026-11', 3)).toBe('2027-02');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-05', 0)).toBe('2026-05');
  });

  it('compares periods', () => {
    expect(comparePeriods('2026-02', '2026-11')).toBeLessThan(0);
    expect(comparePeriods('2027-01', '2026-12')).toBeGreaterThan(0);
    expect(comparePeriods('2026-05', '2026-05')).toBe(0);
  });
});
