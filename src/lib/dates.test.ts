import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addMonths,
  APP_TIME_ZONE,
  comparePeriods,
  daysBetween,
  formatDate,
  formatDateTime,
  formatDay,
  formatPeriod,
  middayOf,
  monthOf,
  resolveTimeZone,
  today,
} from './dates';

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

describe('HR_TIME_ZONE', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('keeps a valid zone and falls back to Europe/Chisinau with one warning for an invalid one', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(resolveTimeZone('Europe/Bucharest')).toBe('Europe/Bucharest');
    expect(resolveTimeZone(undefined)).toBe('Europe/Chisinau');
    expect(resolveTimeZone('')).toBe('Europe/Chisinau');
    expect(warn).not.toHaveBeenCalled();
    expect(resolveTimeZone('Mars/Olympus')).toBe('Europe/Chisinau');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('Mars/Olympus');
  });

  it('validates the variable once at module load, so pages keep working', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('HR_TIME_ZONE', 'Not/AZone');
    vi.resetModules();
    const fresh = await import('./dates');
    expect(fresh.APP_TIME_ZONE).toBe('Europe/Chisinau');
    expect(fresh.today()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    fresh.today();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('display formats', () => {
  it('formats a date as DD.MM.YYYY and leaves other values unchanged', () => {
    expect(formatDate('2026-11-05')).toBe('05.11.2026');
    expect(formatDate('2026-1-5')).toBe('2026-1-5');
    expect(formatDate('')).toBe('');
  });

  it('formats a period as MM.YYYY and leaves other values unchanged', () => {
    expect(formatPeriod('2026-11')).toBe('11.2026');
    expect(formatPeriod('2026')).toBe('2026');
  });

  it('formats timestamps in the application time zone', () => {
    expect(formatDay(Date.UTC(2026, 11, 31, 22, 30))).toBe('01.01.2027');
    expect(formatDateTime(Date.UTC(2026, 11, 31, 22, 30))).toBe('01.01.2027 00:30');
    expect(formatDateTime(Date.UTC(2026, 6, 1, 9, 5))).toBe('01.07.2026 12:05');
  });
});

describe('middayOf', () => {
  it('is 12:00 local time of the day, including the days the clocks change', () => {
    // Europe/Chisinau: UTC+2 in winter, UTC+3 in summer; clocks change on 2026-03-29 and 2026-10-25.
    expect(middayOf('2026-01-15')).toBe(Date.UTC(2026, 0, 15, 10));
    expect(middayOf('2026-07-12')).toBe(Date.UTC(2026, 6, 12, 9));
    expect(middayOf('2026-03-29')).toBe(Date.UTC(2026, 2, 29, 9));
    expect(middayOf('2026-10-25')).toBe(Date.UTC(2026, 9, 25, 10));
    for (const day of ['2026-03-28', '2026-03-29', '2026-03-30', '2026-10-24', '2026-10-25', '2026-10-26']) {
      expect(formatDateTime(middayOf(day))).toBe(`${formatDate(day)} 12:00`);
    }
  });
});
