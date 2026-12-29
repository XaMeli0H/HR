import { describe, expect, it } from 'vitest';
import { one, positive } from './params';

describe('one', () => {
  it('gives a value as it is and the first of a repeated one', () => {
    expect(one({ q: 'two rooms' }, 'q')).toBe('two rooms');
    expect(one({ q: ['first', 'second'] }, 'q')).toBe('first');
  });

  it('gives nothing for what is not there', () => {
    expect(one({}, 'q')).toBeUndefined();
    expect(one({ q: [] }, 'q')).toBeUndefined();
    expect(one({ q: undefined }, 'q')).toBeUndefined();
  });
});

describe('positive', () => {
  it('reads a positive whole number written plainly', () => {
    expect(positive('1')).toBe(1);
    expect(positive('999999999')).toBe(999_999_999);
  });

  it('takes anything else for no number', () => {
    for (const value of [undefined, '', '0', '007', '-1', '1.5', '1e3', ' 1', '1 ', 'one', '1000000000']) {
      expect(positive(value)).toBeUndefined();
    }
  });
});
