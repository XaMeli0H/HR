import { describe, expect, it } from 'vitest';
import { NAV_ITEMS, shownItems } from './nav';

const hrefs = (searchEnabled: boolean) => shownItems(NAV_ITEMS, searchEnabled).map(({ href }) => href);

describe('shownItems', () => {
  it('leaves the menu of a room without the search as it was', () => {
    expect(hrefs(false)).toEqual([
      '/',
      '/employers',
      '/vacancies',
      '/candidates',
      '/deadlines',
      '/expenses',
      '/commission',
      '/housing',
      '/reports',
      '/settings',
    ]);
  });

  it('puts the search between vacancies and candidates when it is on', () => {
    const list = hrefs(true);
    expect(list.slice(list.indexOf('/vacancies'), list.indexOf('/candidates') + 1)).toEqual(['/vacancies', '/search', '/candidates']);
    expect(list.filter((href) => href !== '/search')).toEqual(hrefs(false));
  });
});
