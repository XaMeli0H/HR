import { describe, expect, it } from 'vitest';
import { bpsToPercentInput, parsePercentToBps } from './percent';

describe('parsePercentToBps', () => {
  it.each([
    ['10', 1000],
    ['12,5', 1250],
    ['12.5', 1250],
    ['0', 0],
    ['0,05', 5],
    [' 7,25 ', 725],
    ['100', 10000],
    ['100,00', 10000],
  ])('parses %s', (input, bps) => expect(parsePercentToBps(input)).toBe(bps));

  it.each(['', '  ', '-1', '-0,5', '1,234', '100,01', '101', 'abc', '1,2,3', '10%'])('rejects %j', (input) =>
    expect(parsePercentToBps(input)).toBeNull(),
  );
});

describe('bpsToPercentInput', () => {
  it.each([
    [1000, '10'],
    [1250, '12.5'],
    [5, '0.05'],
    [0, '0'],
    [10000, '100'],
    [725, '7.25'],
  ])('formats %i', (bps, text) => expect(bpsToPercentInput(bps)).toBe(text));

  it('round-trips', () => {
    for (const bps of [0, 1, 99, 1000, 1250, 9999, 10000]) {
      expect(parsePercentToBps(bpsToPercentInput(bps))).toBe(bps);
    }
  });
});
