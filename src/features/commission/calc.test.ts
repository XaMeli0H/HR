import { describe, expect, it } from 'vitest';
import { accrualPeriods, isAccrualPeriod } from './calc';

describe('accrualPeriods', () => {
  it('stops after the term', () => {
    expect(accrualPeriods('2026-11-24', null, 3, '2027-06')).toEqual(['2026-11', '2026-12', '2027-01']);
  });

  it('runs up to upTo inclusive without a term', () => {
    expect(accrualPeriods('2026-11-24', null, null, '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });

  it('is cut by an end date earlier than the term', () => {
    expect(accrualPeriods('2026-11-24', '2026-12-15', 6, '2027-06')).toEqual(['2026-11', '2026-12']);
  });

  it('is cut by upTo earlier than the term', () => {
    expect(accrualPeriods('2026-11-01', null, 12, '2026-12')).toEqual(['2026-11', '2026-12']);
  });

  it('is empty when upTo is before the start', () => {
    expect(accrualPeriods('2026-11-24', null, 3, '2026-10')).toEqual([]);
  });

  it('counts the start month when upTo is that month', () => {
    expect(accrualPeriods('2026-11-24', null, null, '2026-11')).toEqual(['2026-11']);
  });
});

describe('accrualPeriods bounds', () => {
  it('never goes beyond upTo, even with a far end date and no term', () => {
    expect(accrualPeriods('2026-11-24', '2099-12-31', null, '2027-01')).toEqual(['2026-11', '2026-12', '2027-01']);
  });
});

describe('isAccrualPeriod', () => {
  it('is true from the start month through the term and the end month', () => {
    expect(isAccrualPeriod('2026-11', '2026-11-24', null, null)).toBe(true);
    expect(isAccrualPeriod('2030-05', '2026-11-24', null, null)).toBe(true);
    expect(isAccrualPeriod('2027-01', '2026-11-24', null, 3)).toBe(true);
    expect(isAccrualPeriod('2026-12', '2026-11-24', '2026-12-01', null)).toBe(true);
  });

  it('is false before the start, after the term, after the end and without a start', () => {
    expect(isAccrualPeriod('2026-10', '2026-11-24', null, null)).toBe(false);
    expect(isAccrualPeriod('2027-02', '2026-11-24', null, 3)).toBe(false);
    expect(isAccrualPeriod('2027-01', '2026-11-24', '2026-12-01', null)).toBe(false);
    expect(isAccrualPeriod('2026-11', null, null, null)).toBe(false);
  });
});
