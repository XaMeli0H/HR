import { describe, expect, it } from 'vitest';
import type { WeekStats } from './stats';
import {
  FEW_RATINGS,
  goodShare,
  isOverLimit,
  monthName,
  shownWeeks,
  sortRequests,
  spendShare,
  weekRange,
} from './statsView';

// The formatters put different kinds of spaces around the dash: the words are what matters.
const plain = (value: string) => value.replace(/\s+/g, ' ');

const week = (monday: string, numbers: Partial<WeekStats> = {}): WeekStats => ({
  week: monday,
  fitsGood: 0,
  fitsBad: 0,
  maybeGood: 0,
  maybeBad: 0,
  rescued: 0,
  ...numbers,
});

describe('goodShare', () => {
  it('has nothing to say without ratings', () => {
    expect(goodShare(0, 0)).toBeNull();
  });

  it('calls fewer than five ratings few', () => {
    expect(FEW_RATINGS).toBe(5);
    expect(goodShare(3, 1)).toEqual({ percent: 75, good: 3, total: 4, few: true });
    expect(goodShare(4, 1)).toEqual({ percent: 80, good: 4, total: 5, few: false });
  });

  it('rounds to whole percents', () => {
    expect(goodShare(2, 1)?.percent).toBe(67);
  });

  it('covers all good and none good', () => {
    expect(goodShare(6, 0)?.percent).toBe(100);
    expect(goodShare(0, 6)).toEqual({ percent: 0, good: 0, total: 6, few: false });
  });

  it('never rounds a mixed share to all or nothing', () => {
    expect(goodShare(199, 1)?.percent).toBe(99);
    expect(goodShare(1, 300)?.percent).toBe(1);
  });
});

describe('shownWeeks', () => {
  it('is empty when nothing was rated in any week', () => {
    expect(shownWeeks([week('2026-12-21'), week('2026-12-28')])).toEqual([]);
    expect(shownWeeks([])).toEqual([]);
  });

  it('puts the newest first, drops the weeks before the first rating and keeps the later empty ones', () => {
    const weeks = [
      week('2026-12-07'),
      week('2026-12-14', { maybeBad: 1 }),
      week('2026-12-21'),
      week('2026-12-28'),
    ];
    expect(shownWeeks(weeks).map((w) => w.week)).toEqual(['2026-12-28', '2026-12-21', '2026-12-14']);
  });

  it('counts an advert taken back as a rating', () => {
    expect(shownWeeks([week('2026-12-28', { rescued: 1 })])).toHaveLength(1);
  });

  it('leaves the given list as it was', () => {
    const weeks = [week('2026-12-21', { fitsGood: 1 }), week('2026-12-28')];
    shownWeeks(weeks);
    expect(weeks.map((w) => w.week)).toEqual(['2026-12-21', '2026-12-28']);
  });
});

describe('weekRange', () => {
  it('shows Monday to Sunday within a month', () => {
    expect(plain(weekRange('2026-12-21', 'ru'))).toBe('21–27 декабря');
  });

  it('goes over the end of a month', () => {
    expect(plain(weekRange('2026-11-30', 'ru'))).toBe('30 ноября – 6 декабря');
    expect(plain(weekRange('2026-11-30', 'ro'))).toBe('30 noiembrie – 6 decembrie');
    expect(plain(weekRange('2026-11-30', 'en'))).toBe('November 30 – December 6');
  });

  // Over a new year the formatter adds both years by itself, which keeps the range clear.
  it('goes over the end of a year', () => {
    expect(plain(weekRange('2026-12-28', 'ru'))).toBe('28 декабря 2026 г. – 3 января 2027 г.');
    expect(plain(weekRange('2026-12-28', 'ro'))).toBe('28 decembrie 2026 – 3 ianuarie 2027');
    expect(plain(weekRange('2026-12-28', 'en'))).toBe('December 28, 2026 – January 3, 2027');
  });

  // A narrow column must not break inside a date: the only place to wrap is after the dash.
  it('lets the line break only after the dash', () => {
    expect(weekRange('2026-12-21', 'ru')).toBe('21–27\u00a0декабря');
    expect(weekRange('2026-12-21', 'en')).toBe('December\u00a021\u00a0– 27');
    expect(weekRange('2026-11-30', 'ro')).toBe('30\u00a0noiembrie\u00a0– 6\u00a0decembrie');
    expect(weekRange('2026-12-28', 'ru')).toBe(
      '28\u00a0декабря\u00a02026\u00a0г.\u00a0– 3\u00a0января\u00a02027\u00a0г.',
    );
    expect(weekRange('2026-12-28', 'ro')).toBe('28\u00a0decembrie\u00a02026\u00a0– 3\u00a0ianuarie\u00a02027');
    expect(weekRange('2026-12-28', 'en')).toBe('December\u00a028,\u00a02026\u00a0– January\u00a03,\u00a02027');
  });

  it('counts the days in UTC also west of it', () => {
    const zone = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      // The zone has really changed: midnight UTC is still the day before there.
      expect(new Date('2026-12-21T00:00:00Z').getDate()).toBe(20);
      expect(plain(weekRange('2026-12-21', 'ru'))).toBe('21–27 декабря');
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });
});

describe('monthName', () => {
  it('gives the month and the year in words, without extras', () => {
    expect(monthName('2026-01', 'ru')).toBe('январь 2026');
    expect(monthName('2026-01', 'ro')).toBe('ianuarie 2026');
    expect(monthName('2026-01', 'en')).toBe('January 2026');
  });
});

describe('spendShare', () => {
  it('has no share without a limit', () => {
    expect(spendShare(5_000_000, null)).toBeNull();
  });

  it('gives whole percents of the limit', () => {
    expect(spendShare(0, 50)).toBe(0);
    expect(spendShare(12_340_000, 50)).toBe(25);
    expect(spendShare(50_000_000, 50)).toBe(100);
  });

  it('keeps an exact percent exact', () => {
    expect(spendShare(29_000_000, 100)).toBe(29);
    expect(spendShare(57_000_000, 100)).toBe(57);
    expect(spendShare(58_000_000, 100)).toBe(58);
  });

  it('never goes over 100', () => {
    expect(spendShare(75_000_000, 50)).toBe(100);
  });

  it('rounds as the amount beside it is rounded', () => {
    // 0.996 of 5 is shown as «$1.00 of $5.00».
    expect(spendShare(996_000, 5)).toBe(20);
  });

  it('does not round up to a full bar', () => {
    expect(spendShare(49_900_000, 50)).toBe(99);
    expect(spendShare(4_999_000, 5)).toBe(99);
    expect(spendShare(5_000_000, 5)).toBe(100);
  });

  it('does not round what is spent down to nothing', () => {
    expect(spendShare(0, 5)).toBe(0);
    expect(spendShare(1, 5)).toBe(1);
  });

  it('shows a zero limit as used up, never as NaN or Infinity', () => {
    expect(spendShare(0, 0)).toBe(100);
    expect(spendShare(1, 0)).toBe(100);
  });
});

describe('isOverLimit', () => {
  it('is true only when more than the limit is spent', () => {
    expect(isOverLimit(49_999_999, 50)).toBe(false);
    expect(isOverLimit(50_000_000, 50)).toBe(false);
    expect(isOverLimit(50_000_001, 50)).toBe(true);
    expect(isOverLimit(0, 0)).toBe(false);
    expect(isOverLimit(1, 0)).toBe(true);
  });

  it('is never true without a limit', () => {
    expect(isOverLimit(75_000_000, null)).toBe(false);
  });
});

describe('sortRequests', () => {
  it('puts the working ones first and the archived last, keeping the order inside', () => {
    const requests = [
      { id: 1, state: 'archived' },
      { id: 2, state: 'active' },
      { id: 3, state: 'paused' },
      { id: 4, state: 'active' },
      { id: 5, state: 'archived' },
    ] as const;
    expect(sortRequests(requests).map((r) => r.id)).toEqual([2, 4, 3, 1, 5]);
    expect(requests.map((r) => r.id)).toEqual([1, 2, 3, 4, 5]);
  });
});
