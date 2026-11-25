import { describe, expect, it } from 'vitest';
import { safeQuery } from './listQuery';

describe('safeQuery', () => {
  it('keeps a plain query string of the list', () => {
    expect(safeQuery('?status=all&page=3')).toBe('?status=all&page=3');
    expect(safeQuery('?q=%D0%90%D0%BD%D0%B2%D0%B0%D1%80')).toBe('?q=%D0%90%D0%BD%D0%B2%D0%B0%D1%80');
  });

  it('falls back to the default list for anything else', () => {
    for (const bad of [null, undefined, '', '//evil.example', 'https://evil.example', '/candidates?x=1', '?a=1#x', '? a', `?${'a'.repeat(1000)}`]) {
      expect(safeQuery(bad)).toBe('');
    }
  });
});
