import { describe, expect, it } from 'vitest';
import {
  CURRENCIES,
  formatMoney,
  formatRate,
  minorToInput,
  parseMoney,
  parseRate,
  percentOf,
  toBase,
} from './money';

describe('parseMoney', () => {
  it('parses human input into minor units', () => {
    expect(parseMoney('1 234,50')).toBe(123450);
    expect(parseMoney('1234.5')).toBe(123450);
    expect(parseMoney('1 234,05')).toBe(123405);
    expect(parseMoney(' 42 ')).toBe(4200);
    expect(parseMoney('0')).toBe(0);
  });

  it('adds decimal amounts without losing cents', () => {
    expect(parseMoney('0,1')! + parseMoney('0,2')!).toBe(30);
  });

  it('rejects empty, negative and malformed input', () => {
    expect(parseMoney('')).toBeNull();
    expect(parseMoney('   ')).toBeNull();
    expect(parseMoney('abc')).toBeNull();
    expect(parseMoney('-5')).toBeNull();
    expect(parseMoney('1.234')).toBeNull();
    expect(parseMoney('1,2,3')).toBeNull();
    expect(parseMoney('1.')).toBeNull();
    expect(parseMoney('.5')).toBeNull();
    expect(parseMoney('12a')).toBeNull();
    expect(parseMoney('99999999999999999')).toBeNull();
  });
});

describe('minorToInput', () => {
  it('turns minor units back into text that parseMoney accepts', () => {
    expect(minorToInput(123450)).toBe('1234.50');
    expect(minorToInput(5)).toBe('0.05');
    expect(parseMoney(minorToInput(987654))).toBe(987654);
  });
});

describe('conversions', () => {
  it('converts to base currency with micro-rate', () => {
    expect(toBase(45000, 19_500_000)).toBe(877500);
    expect(toBase(12345, 1_000_000)).toBe(12345);
  });

  it('takes a percentage in basis points', () => {
    expect(percentOf(1200000, 1000)).toBe(120000);
    expect(percentOf(333, 1000)).toBe(33);
  });
});

describe('formatMoney', () => {
  it('formats minor units with currency for the locale', () => {
    expect(formatMoney(123450, 'EUR', 'en')).toBe('€1,234.50');
    expect(formatMoney(5, 'USD', 'en')).toBe('$0.05');
  });

  it('lists supported currencies', () => {
    expect(CURRENCIES).toEqual(['MDL', 'EUR', 'USD']);
  });
});

describe('rates', () => {
  it('parses a decimal rate into micro units', () => {
    expect(parseRate('19,5')).toBe(19_500_000);
    expect(parseRate('17.812345')).toBe(17_812_345);
    expect(parseRate('1')).toBe(1_000_000);
  });

  it('rejects zero, negative and malformed rates', () => {
    expect(parseRate('0')).toBeNull();
    expect(parseRate('-1')).toBeNull();
    expect(parseRate('1.1234567')).toBeNull();
    expect(parseRate('')).toBeNull();
  });

  it('formats micro units back to a decimal string', () => {
    expect(formatRate(19_500_000)).toBe('19.5');
    expect(formatRate(17_812_345)).toBe('17.812345');
    expect(formatRate(1_000_000)).toBe('1');
  });
});
