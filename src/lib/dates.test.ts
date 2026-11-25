import { afterEach, describe, expect, it, vi } from 'vitest';
import { addMonths, APP_TIME_ZONE, comparePeriods, daysBetween, monthOf, today } from './dates';

describe('dates', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns today as YYYY-MM-DD', () => {
    expect(today()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('takes today in the application time zone, not the host one', () => {
    expect(APP_TIME_ZONE).toBe('Europe/Chisinau');
    vi.useFakeTimers({ toFake: ['Date'] });
    // 22:30 UTC on New Year's Eve is already 00:30 on 1 January in Chisinau (UTC+2).
    vi.setSystemTime(new Date('2026-12-31T22:30:00Z'));
    expect(today()).toBe('2027-01-01');
    vi.setSystemTime(new Date('2026-07-01T20:59:00Z'));
    expect(today()).toBe('2026-07-01');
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
