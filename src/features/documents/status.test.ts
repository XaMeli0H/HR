import { describe, expect, it } from 'vitest';
import { documentStatus } from './status';

describe('documentStatus', () => {
  const today = '2026-11-25';

  it('is none without an expiry date', () => {
    expect(documentStatus(null, today)).toBe('none');
  });

  it('is expiring on the expiry day itself', () => {
    expect(documentStatus('2026-11-25', today)).toBe('expiring');
  });

  it('is expiring with exactly 30 days left', () => {
    expect(documentStatus('2026-12-25', today)).toBe('expiring');
  });

  it('is ok with 31 days left', () => {
    expect(documentStatus('2026-12-26', today)).toBe('ok');
  });

  it('is expired from the day after the expiry date', () => {
    expect(documentStatus('2026-11-24', today)).toBe('expired');
  });

  it('counts across a year boundary', () => {
    expect(documentStatus('2027-01-01', '2026-12-02')).toBe('expiring');
    expect(documentStatus('2027-01-02', '2026-12-02')).toBe('ok');
  });
});
