import { describe, expect, it } from 'vitest';
import { accrualPeriods } from './calc';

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
