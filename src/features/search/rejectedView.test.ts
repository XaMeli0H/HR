import { describe, expect, it } from 'vitest';
import type { Rejected } from './findings';
import { parseRejectedQuery, promoteChoices, REJECTED_QUERY_MAX, rejectedHref, rejectionReason } from './rejectedView';

describe('parseRejectedQuery', () => {
  it('reads the words, the request and the advert to go on from', () => {
    expect(parseRejectedQuery({ q: 'two rooms', request: '7', after: '41' }, [7])).toEqual({
      query: 'two rooms',
      requestId: 7,
      after: 41,
    });
  });

  it('takes the empty values a GET form sends as no value', () => {
    expect(parseRejectedQuery({ q: '', request: '', after: '' }, [7])).toEqual({});
    expect(parseRejectedQuery({ q: '   ' }, [7])).toEqual({});
  });

  it('takes the first of a repeated value', () => {
    expect(parseRejectedQuery({ q: ['one', 'two'], request: ['7', '8'], after: ['41', '5'] }, [7, 8])).toEqual({
      query: 'one',
      requestId: 7,
      after: 41,
    });
  });

  it.each(['abc', '-7', '0', '7.5', ' 7', '1e1', '99'])('ignores the request «%s»', (request) => {
    expect(parseRejectedQuery({ request }, [7, 10])).toEqual({});
  });

  it.each(['0', '-1', 'abc', '2.5'])('starts from the beginning for «%s»', (after) => {
    expect(parseRejectedQuery({ after }, [])).toEqual({});
  });

  it('trims the words and cuts a long text', () => {
    expect(parseRejectedQuery({ q: '  flat  ' }, []).query).toBe('flat');
    expect(parseRejectedQuery({ q: 'a'.repeat(500) }, []).query).toBe('a'.repeat(REJECTED_QUERY_MAX));
    expect(REJECTED_QUERY_MAX).toBe(200);
  });
});

describe('rejectedHref', () => {
  it('writes only what differs from the start', () => {
    expect(rejectedHref({})).toBe('/search/rejected');
    expect(rejectedHref({ query: 'a&b c', requestId: 7, after: 41 })).toBe('/search/rejected?q=a%26b+c&request=7&after=41');
  });
});

describe('rejectionReason', () => {
  const review = (matchId: number, patch: Partial<Rejected['reviews'][number]> = {}): Rejected['reviews'][number] => ({
    matchId,
    requestId: matchId,
    requestTitle: `Request ${matchId}`,
    state: 'done',
    explanation: 'too far',
    ...patch,
  });

  it('says the program could not read the advert, whatever else there is', () => {
    expect(rejectionReason({ failed: true, reviews: [] })).toEqual({ kind: 'failed' });
    expect(rejectionReason({ failed: true, reviews: [review(1)] })).toEqual({ kind: 'failed' });
  });

  it('says it was turned down at first look when no request reviewed it', () => {
    expect(rejectionReason({ failed: false, reviews: [] })).toEqual({ kind: 'screen' });
  });

  it('gives a line per request by the state of its review', () => {
    const reviews = [
      review(1),
      review(2, { state: 'error', explanation: null }),
      review(3, { explanation: null }),
    ];
    const reason = rejectionReason({ failed: false, reviews });
    if (reason.kind !== 'reviews') throw new Error(reason.kind);
    expect(reason.first.map((line) => [line.title, line.status, line.explanation])).toEqual([
      ['Request 1', 'explained', 'too far'],
      ['Request 2', 'error', null],
      ['Request 3', 'silent', null],
    ]);
  });

  it('keeps three lines in sight and folds the rest', () => {
    const three = rejectionReason({ failed: false, reviews: [1, 2, 3].map((id) => review(id)) });
    expect(three).toMatchObject({ kind: 'reviews', more: [] });
    const five = rejectionReason({ failed: false, reviews: [1, 2, 3, 4, 5].map((id) => review(id)) });
    if (five.kind !== 'reviews') throw new Error(five.kind);
    expect(five.first.map((line) => line.matchId)).toEqual([1, 2, 3]);
    expect(five.more.map((line) => line.matchId)).toEqual([4, 5]);
  });
});

describe('promoteChoices', () => {
  const requests = [
    { id: 1, title: 'Cooks', state: 'active' },
    { id: 2, title: 'Rooms', state: 'paused' },
    { id: 3, title: 'Old', state: 'archived' },
  ] as const;

  it('offers every request but the archived ones, marking the paused', () => {
    expect(promoteChoices(requests, undefined)).toEqual({
      options: [
        { id: 1, title: 'Cooks', paused: false },
        { id: 2, title: 'Rooms', paused: true },
      ],
      initial: undefined,
    });
  });

  it('starts with the request of the filter, unless it cannot take', () => {
    expect(promoteChoices(requests, 2).initial).toBe(2);
    expect(promoteChoices(requests, 3).initial).toBeUndefined();
  });
});
