import { describe, expect, it } from 'vitest';
import { formatUsd, limitState } from './money';

describe('formatUsd', () => {
  it('shows millionths of a dollar as money', () => {
    expect(formatUsd(12_340_000, 'en')).toBe('$12.34');
    expect(formatUsd(0, 'en')).toBe('$0.00');
    expect(formatUsd(12_340_000, 'ru')).toContain('12,34');
    expect(formatUsd(12_340_000, 'ro')).toContain('12,34');
  });

  it('rounds to cents', () => {
    expect(formatUsd(1_236_000, 'en')).toBe('$1.24');
    expect(formatUsd(1_234_000, 'en')).toBe('$1.23');
  });
});

describe('limitState', () => {
  it('has nothing to say without a limit', () => {
    expect(limitState(999_000_000, null)).toBe('ok');
  });

  it('warns from 80 % of the limit', () => {
    expect(limitState(7_999_999, 10)).toBe('ok');
    expect(limitState(8_000_000, 10)).toBe('near');
    expect(limitState(24_600_000, 25)).toBe('near');
    expect(limitState(100, null)).toBe('ok');
  });

  it('is reached once what is left does not cover the next call', () => {
    expect(limitState(600_000, 1)).toBe('ok');
    expect(limitState(780_000, 1)).toBe('reached');
    expect(limitState(24_750_000, 25)).toBe('reached');
    expect(limitState(10_000_000, 10)).toBe('reached');
    expect(limitState(11_000_000, 10)).toBe('reached');
  });
});
