import { describe, expect, it } from 'vitest';
import {
  againWord,
  answerTone,
  contactHref,
  excludeDoubt,
  filteredHref,
  filterHides,
  findingsEmpty,
  findingsHref,
  isUnreviewedByHand,
  parseFindingsQuery,
  sumFindingCounts,
  unreviewed,
  waitingWord,
} from './findingsView';
import type { SearchAnswer, SearchContactType } from './types';

describe('parseFindingsQuery', () => {
  it('reads what the address says', () => {
    expect(parseFindingsQuery({ show: 'bad', request: '7', verdict: 'maybe', page: '3' }, [7])).toEqual({
      show: 'bad',
      requestId: 7,
      verdict: 'maybe',
      page: 3,
    });
  });

  it('takes rubbish and a request the room has not got as nothing', () => {
    expect(parseFindingsQuery({ show: 'all', request: '8', verdict: 'no', after: '-2' }, [7])).toEqual({ show: 'new', page: 1 });
    expect(parseFindingsQuery({ request: '7.0', after: 'x' }, [7])).toEqual({ show: 'new', page: 1 });
    expect(parseFindingsQuery({ show: 'good', page: '1e3' }, [])).toEqual({ show: 'good', page: 1 });
    expect(parseFindingsQuery({ show: 'good', page: '0' }, [])).toEqual({ show: 'good', page: 1 });
  });

  it('goes on from a card among the new ones, and by page numbers elsewhere', () => {
    expect(parseFindingsQuery({ after: '41', page: '3' }, [])).toEqual({ show: 'new', page: 1, after: 41 });
    expect(parseFindingsQuery({ show: 'bad', after: '41', page: '3' }, [])).toEqual({ show: 'bad', page: 3 });
  });

  it('takes the first of a repeated parameter', () => {
    expect(parseFindingsQuery({ show: ['good', 'bad'], request: ['7'] }, [7])).toEqual({ show: 'good', requestId: 7, page: 1 });
  });
});

describe('findingsHref', () => {
  it('leaves the defaults out', () => {
    expect(findingsHref({ show: 'new', page: 1 })).toBe('/search');
  });

  it('writes the rest', () => {
    expect(findingsHref({ show: 'hidden', requestId: 7, verdict: 'fits', page: 2 })).toBe(
      '/search?show=hidden&request=7&verdict=fits&page=2',
    );
    expect(findingsHref({ show: 'new', requestId: 7, page: 1, after: 41 })).toBe('/search?request=7&after=41');
  });
});

describe('filteredHref', () => {
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [name, value] of Object.entries(fields)) data.set(name, value);
    return data;
  };

  it('takes the whole form, on the same tab', () => {
    expect(filteredHref('good', form({ request: '7', verdict: 'maybe' }))).toBe('/search?show=good&request=7&verdict=maybe');
    expect(filteredHref('new', form({ request: '', verdict: 'fits' }))).toBe('/search?verdict=fits');
    expect(filteredHref('new', form({ request: '', verdict: '' }))).toBe('/search');
  });
});

describe('sumFindingCounts', () => {
  const counts = new Map([
    [1, { new: 1, good: 2, bad: 3, hidden: 4 }],
    [2, { new: 10, good: 20, bad: 30, hidden: 40 }],
  ]);

  it('adds all requests up', () => {
    expect(sumFindingCounts(counts)).toEqual({ new: 11, good: 22, bad: 33, hidden: 44 });
  });

  it('takes one request, and zeros for one without findings', () => {
    expect(sumFindingCounts(counts, 2)).toEqual({ new: 10, good: 20, bad: 30, hidden: 40 });
    expect(sumFindingCounts(counts, 3)).toEqual({ new: 0, good: 0, bad: 0, hidden: 0 });
  });
});

describe('answerTone', () => {
  it('says whether an answer speaks for the advert', () => {
    expect([answerTone('must', 'yes'), answerTone('plus', 'yes')]).toEqual(['success', 'success']);
    expect([answerTone('exclude', 'yes'), answerTone('minus', 'yes')]).toEqual(['danger', 'danger']);
    expect([answerTone('must', 'no'), answerTone('exclude', 'no')]).toEqual(['danger', 'success']);
    expect([answerTone('plus', 'no'), answerTone('minus', 'no')]).toEqual(['neutral', 'neutral']);
  });

  it('warns about an unknown only where the condition is required', () => {
    expect(answerTone('must', 'unknown')).toBe('warning');
    for (const kind of ['exclude', 'plus', 'minus'] as const) expect(answerTone(kind, 'unknown')).toBe('neutral');
  });
});

describe('excludeDoubt', () => {
  const answer = (kind: SearchAnswer['kind'], value: SearchAnswer['answer']): SearchAnswer => ({
    conditionId: 1,
    kind,
    text: 't',
    answer: value,
    quote: null,
  });

  const doubted: SearchAnswer = { ...answer('exclude', 'unknown'), doubt: true };

  it('is there when the advert is to be checked and an excluding condition is in doubt', () => {
    expect(excludeDoubt('maybe', [answer('must', 'yes'), doubted])).toBe(true);
    expect(excludeDoubt('maybe', [answer('must', 'unknown'), doubted])).toBe(true);
  });

  it('is not there otherwise', () => {
    // everything required is met, and it is what is offered that is not clear
    expect(excludeDoubt('maybe', [answer('must', 'yes'), answer('exclude', 'unknown')])).toBe(false);
    expect(excludeDoubt('fits', [doubted])).toBe(false);
    expect(excludeDoubt('no', [doubted])).toBe(false);
    expect(excludeDoubt(null, [doubted])).toBe(false);
  });
});

describe('contactHref', () => {
  const href = (type: SearchContactType, value: string) => contactHref({ type, value });

  it('dials a phone and a viber number by its digits', () => {
    expect(href('phone', '+373 (69) 123-456')).toBe('tel:+37369123456');
    expect(href('phone', '069 123 456')).toBe('tel:069123456');
    expect(href('viber', '069123456')).toBe('tel:069123456');
    expect(href('phone', '12345')).toBeNull();
  });

  it('ends a number at a comma or a semicolon and dials the first', () => {
    expect(href('phone', '22-12-34, 22-12-35')).toBe('tel:221234');
    expect(href('viber', '069123456; 079123456')).toBe('tel:069123456');
    expect(href('whatsapp', '+373 69 123 456, +373 79 123 456')).toBe('https://wa.me/37369123456');
    expect(href('phone', '+373 (69) 12-34-56')).toBe('tel:+37369123456');
  });

  it('knows a number with its country code in brackets or after two zeros', () => {
    expect(href('phone', '(+373) 69 123 456')).toBe('tel:+37369123456');
    expect(href('viber', '(0040) 721 000 111')).toBe('tel:+40721000111');
    expect(href('whatsapp', '(+373) 69 123 456')).toBe('https://wa.me/37369123456');
    expect(href('whatsapp', '(0040) 721 000 111')).toBe('https://wa.me/40721000111');
  });

  it('takes a number up to the next word', () => {
    expect(href('phone', '069123456 после 18:00')).toBe('tel:069123456');
    expect(href('phone', 'тел. 069 123 456')).toBe('tel:069123456');
    expect(href('whatsapp', '+373 69 123 456 до 20:00')).toBe('https://wa.me/37369123456');
  });

  it('opens telegram by a name, a link or an international number', () => {
    for (const value of ['ivan_petrov', '@ivan_petrov', 't.me/ivan_petrov', 'https://t.me/ivan_petrov/']) {
      expect(href('telegram', value)).toBe('https://t.me/ivan_petrov');
    }
    expect(href('telegram', '+373 69 123 456')).toBe('https://t.me/+37369123456');
    expect(href('telegram', 'https://t.me/+37369123456')).toBe('https://t.me/+37369123456');
    for (const value of ['069123456', 'Иван', 'viber', 'https://evil.example/ivan_petrov']) {
      expect(href('telegram', value)).toBeNull();
    }
  });

  it('opens an address of a messenger as it is, written in full or not', () => {
    expect(href('telegram', 't.me/+37AbCdEfGh1234567')).toBe('https://t.me/+37AbCdEfGh1234567');
    expect(href('telegram', 'https://t.me/joinchat/AbCdEf')).toBe('https://t.me/joinchat/AbCdEf');
    expect(href('telegram', 'telegram.me/ivan_petrov')).toBe('https://telegram.me/ivan_petrov');
    expect(href('whatsapp', 'https://wa.me/37369123456')).toBe('https://wa.me/37369123456');
    expect(href('whatsapp', 'wa.me/37369123456')).toBe('https://wa.me/37369123456');
    expect(href('link', 't.me/flats_md')).toBe('https://t.me/flats_md');
    expect(href('whatsapp', 'https://evil.example/wa.me/37369123456')).toBeNull();
  });

  it('writes to whatsapp only by an international number', () => {
    expect(href('whatsapp', '+373 69 123 456')).toBe('https://wa.me/37369123456');
    expect(href('whatsapp', '00373 69 123 456')).toBe('https://wa.me/37369123456');
    expect(href('whatsapp', '069 123 456')).toBeNull();
  });

  it('writes mail only to a plain address', () => {
    expect(href('email', ' a.b@mail.md ')).toBe('mailto:a.b@mail.md');
    for (const value of ['a@b', 'a@mail.md?body=x', 'a@mail.md%3Fbcc=x', 'a @mail.md']) expect(href('email', value)).toBeNull();
  });

  it('links only web addresses and never an unnamed kind', () => {
    expect(href('link', 'https://example.com/a')).toBe('https://example.com/a');
    expect(href('link', 'javascript:alert(1)')).toBeNull();
    expect(href('other', 'https://example.com')).toBeNull();
  });
});

describe('isUnreviewedByHand', () => {
  it('is what a person took and the program has not reviewed', () => {
    expect(isUnreviewedByHand({ reason: 'manual', state: 'waiting' })).toBe(true);
    expect(isUnreviewedByHand({ reason: 'manual', state: 'error' })).toBe(true);
    expect(isUnreviewedByHand({ reason: 'manual', state: 'done' })).toBe(false);
    expect(isUnreviewedByHand({ reason: 'screen', state: 'waiting' })).toBe(false);
  });
});

describe('waitingWord', () => {
  it('says that the review is to come', () => {
    expect(waitingWord('waiting', 'active')).toBe('waiting');
    expect(waitingWord('taken', 'active')).toBe('waiting');
  });

  it('says that nobody reviews for a request that is not at work', () => {
    expect(waitingWord('waiting', 'paused')).toBe('waitingPaused');
    expect(waitingWord('waiting', 'archived')).toBe('waitingArchived');
    // Held by a portion that ended halfway: it goes back to the queue and waits like the others.
    expect(waitingWord('taken', 'paused')).toBe('waitingPaused');
  });

  it('says that the review failed whatever the request does', () => {
    for (const request of ['active', 'paused', 'archived'] as const) expect(waitingWord('error', request)).toBe('failed');
  });
});

describe('againWord', () => {
  it('says what a finding with an earlier conclusion waits for', () => {
    for (const state of ['waiting', 'taken', 'done'] as const) {
      expect(againWord(state, 'active')).toBe('again');
      expect(againWord(state, 'paused')).toBe('againPaused');
      expect(againWord(state, 'archived')).toBe('againArchived');
    }
  });

  it('says that the review failed whatever the request does', () => {
    for (const request of ['active', 'paused', 'archived'] as const) expect(againWord('error', request)).toBe('againFailed');
  });
});

describe('filterHides', () => {
  const unfiltered = { new: 3, good: 0, bad: 0, hidden: 0 };

  it('is true when a filter is set and the tab has findings without it', () => {
    expect(filterHides({ show: 'new', requestId: 1, page: 1 }, unfiltered)).toBe(true);
    expect(filterHides({ show: 'new', verdict: 'fits', page: 1 }, unfiltered)).toBe(true);
  });

  it('is false without a filter, and when the tab is empty without it too', () => {
    expect(filterHides({ show: 'new', page: 1 }, unfiltered)).toBe(false);
    expect(filterHides({ show: 'good', requestId: 1, page: 1 }, unfiltered)).toBe(false);
  });
});

describe('unreviewed', () => {
  it('counts what waits and what is being reviewed, not what was given up', () => {
    expect(unreviewed({ waitingItems: 100, waitingMatches: 20, taken: 3, failed: 5000, activeRequests: 1 })).toBe(123);
  });
});

describe('findingsEmpty', () => {
  const none = { new: 0, good: 0, bad: 0, hidden: 0 };
  const room = {
    query: { show: 'new', page: 1 },
    requests: 1,
    activeRequests: 1,
    hasAdverts: true,
    pending: 0,
    unfiltered: none,
  } as const;

  it('leads a newcomer by the next step', () => {
    expect(findingsEmpty({ ...room, requests: 0, activeRequests: 0, hasAdverts: false })).toBe('noRequests');
    expect(findingsEmpty({ ...room, hasAdverts: false })).toBe('noAdverts');
  });

  it('has no adverts whatever the tab and the filter', () => {
    expect(findingsEmpty({ ...room, hasAdverts: false, query: { show: 'good', requestId: 1, page: 1 } })).toBe('noAdverts');
  });

  it('blames the filter only when the tab is not empty without it', () => {
    const unfiltered = { ...none, new: 3 };
    expect(findingsEmpty({ ...room, unfiltered, query: { show: 'new', requestId: 1, page: 1 } })).toBe('filtered');
    expect(findingsEmpty({ ...room, unfiltered, query: { show: 'good', verdict: 'fits', page: 1 } })).toBe('good');
    expect(findingsEmpty({ ...room, query: { show: 'new', verdict: 'fits', page: 1 } })).toBe('noNew');
  });

  it('goes from the missing step to the review, then to the filter, then to the tab', () => {
    // Every reason at once; each line takes the first one away.
    const query = { show: 'new', requestId: 1, page: 1 } as const;
    const all = { query, requests: 0, activeRequests: 1, hasAdverts: false, pending: 2, unfiltered: { ...none, new: 3 } };
    expect(findingsEmpty(all)).toBe('noRequests');
    expect(findingsEmpty({ ...all, requests: 1 })).toBe('noAdverts');
    expect(findingsEmpty({ ...all, requests: 1, hasAdverts: true })).toBe('analyzing');
    expect(findingsEmpty({ ...all, requests: 1, hasAdverts: true, pending: 0 })).toBe('filtered');
    expect(findingsEmpty({ ...all, requests: 1, hasAdverts: true, pending: 0, unfiltered: none })).toBe('noNew');
  });

  it('does not blame the filter for what the review has not got to yet', () => {
    const waiting = { ...room, pending: 2, unfiltered: { ...none, new: 3, good: 1 } };
    expect(findingsEmpty({ ...waiting, query: { show: 'new', verdict: 'fits', page: 1 } })).toBe('analyzing');
    // The review puts nothing in the other tabs, and there is none while no request works.
    expect(findingsEmpty({ ...waiting, query: { show: 'good', requestId: 1, page: 1 } })).toBe('filtered');
    expect(findingsEmpty({ ...waiting, activeRequests: 0, query: { show: 'new', requestId: 1, page: 1 } })).toBe('filtered');
  });

  it('says whether new ones may still come', () => {
    expect(findingsEmpty({ ...room, pending: 2 })).toBe('analyzing');
    expect(findingsEmpty(room)).toBe('noNew');
  });

  it('promises no review while no request works', () => {
    expect(findingsEmpty({ ...room, activeRequests: 0, pending: 2 })).toBe('paused');
    expect(findingsEmpty({ ...room, activeRequests: 0 })).toBe('noNew');
  });

  it('promises no review for a filtered request that is not at work', () => {
    const query = { show: 'new', requestId: 1, page: 1 } as const;
    for (const requestState of ['paused', 'archived'] as const) {
      const idle = { ...room, query, requestState, pending: 2 };
      expect(findingsEmpty({ ...idle, unfiltered: { ...none, new: 3 } })).toBe('filtered');
      // Another request works: not all of them are on pause.
      expect(findingsEmpty(idle)).toBe('noNew');
    }
  });

  it('promises the review for a filtered request at work, and under a filter by conclusion', () => {
    const waiting = { ...room, pending: 2, unfiltered: { ...none, new: 3 } };
    expect(findingsEmpty({ ...waiting, requestState: 'active', query: { show: 'new', requestId: 1, page: 1 } })).toBe('analyzing');
    expect(findingsEmpty({ ...waiting, query: { show: 'new', verdict: 'fits', page: 1 } })).toBe('analyzing');
  });

  it('says that all requests are on pause under a filter with nothing behind it', () => {
    const query = { show: 'new', requestId: 1, page: 1 } as const;
    expect(findingsEmpty({ ...room, query, requestState: 'paused', activeRequests: 0, pending: 2 })).toBe('paused');
  });

  it('names the other lists whatever the queue holds', () => {
    for (const show of ['good', 'bad', 'hidden'] as const) {
      expect(findingsEmpty({ ...room, pending: 2, query: { show, page: 1 } })).toBe(show);
    }
  });
});
