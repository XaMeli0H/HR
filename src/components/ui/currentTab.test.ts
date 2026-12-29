import { describe, expect, it } from 'vitest';
import { isCurrentTab } from './currentTab';

describe('isCurrentTab', () => {
  it('matches only the exact address by default', () => {
    const item = { href: '/candidates/5' };
    expect(isCurrentTab('/candidates/5', item)).toBe(true);
    expect(isCurrentTab('/candidates/5/work', item)).toBe(false);
    expect(isCurrentTab('/candidates', item)).toBe(false);
  });

  it('also matches the pages below the address of a nested tab', () => {
    const item = { href: '/search/requests', nested: true } as const;
    expect(isCurrentTab('/search/requests', item)).toBe(true);
    expect(isCurrentTab('/search/requests/new', item)).toBe(true);
    expect(isCurrentTab('/search/requests/12', item)).toBe(true);
    expect(isCurrentTab('/search/requestsx', item)).toBe(false);
    expect(isCurrentTab('/search', item)).toBe(false);
  });
});
