import { beforeEach, describe, expect, it } from 'vitest';
import type { BaseDb, Db } from '@/db';
import { searchItems, searchMatches, searchRequests, searchSources, searchUsage } from '@/db/schema';
import { addTestRoom, createBaseTestDb, createTestDb } from '@/test/db';
import { monthSpend } from './budget';
import { countForRequest, countForSource } from './counters';
import { setSearchSettings } from './settings';
import { searchSpend, searchStats, sourceStats, STATS_WEEKS } from './stats';

/** Wednesday; its week starts on Monday 2026-12-28. */
const NOW = Date.parse('2026-12-30T12:00:00.000Z');
const DAY = '2026-12-30';
/** The Monday of the oldest of the eight weeks. */
const FIRST_MONDAY = Date.parse('2026-11-09T00:00:00.000Z');

let db: Db;
let nextKey = 0;

async function addSource(d: Db, title: string, url: string | null = null): Promise<number> {
  const [row] = await d
    .insert(searchSources)
    .values({ roomId: d.roomId, kind: 'manual', externalId: `s${++nextKey}`, title, url })
    .returning({ id: searchSources.id });
  return row.id;
}

async function addRequest(d: Db, title: string, state: 'active' | 'paused' | 'archived' = 'active'): Promise<number> {
  const [row] = await d
    .insert(searchRequests)
    .values({
      roomId: d.roomId,
      kind: 'other',
      state,
      title,
      text: title,
      brief: { looking: title, author: '', geography: '', languages: '', extract: [] },
      updatedAt: 1,
    })
    .returning({ id: searchRequests.id });
  return row.id;
}

type Pair = Partial<Pick<typeof searchMatches.$inferInsert, 'reason' | 'verdict' | 'rating' | 'ratedAt' | 'hidden'>>;

/** A pair of the request with a new advert. */
async function addMatch(d: Db, requestId: number, sourceId: number, pair: Pair): Promise<void> {
  const key = `i${++nextKey}`;
  const [item] = await d
    .insert(searchItems)
    .values({ roomId: d.roomId, sourceId, externalId: key, text: key, textHash: key, receivedAt: NOW, expiresAt: NOW })
    .returning({ id: searchItems.id });
  await d
    .insert(searchMatches)
    .values({ roomId: d.roomId, requestId, itemId: item.id, reason: 'screen', ratedAt: NOW, ...pair });
}

async function addUsage(
  d: Db,
  step: 'parse' | 'screen' | 'review',
  costMicroUsd: number,
  extra: { month?: string; requestId?: number | null; state?: 'reserved' | 'done' } = {},
): Promise<void> {
  const { month = '2026-12', requestId = null, state = 'done' } = extra;
  await d
    .insert(searchUsage)
    .values({ roomId: d.roomId, month, day: `${month}-01`, step, requestId, model: 'm', state, costMicroUsd });
}

const at = (iso: string) => Date.parse(iso);
const emptyWeek = { fitsGood: 0, fitsBad: 0, maybeGood: 0, maybeBad: 0, rescued: 0 };

beforeEach(async () => {
  db = await createTestDb();
});

describe('an empty room', () => {
  it('has zeros, no rows and eight weeks', async () => {
    const stats = await searchStats(db, NOW);
    expect(stats.spend).toEqual({ month: '2026-12', parse: 0, screen: 0, review: 0, total: 0, limitUsd: null });
    expect(stats.requests).toEqual([]);
    expect(stats.sources).toEqual([]);
    expect(STATS_WEEKS).toBe(8);
    expect(stats.weeks).toEqual(
      ['11-09', '11-16', '11-23', '11-30', '12-07', '12-14', '12-21', '12-28'].map((d) => ({
        week: `2026-${d}`,
        ...emptyWeek,
      })),
    );
  });
});

describe('searchSpend', () => {
  it('sums the month by step, reservations included, as the budget does', async () => {
    await setSearchSettings(db, { enabled: true, monthlyLimitUsd: 25 });
    await addUsage(db, 'parse', 10);
    await addUsage(db, 'screen', 200);
    await addUsage(db, 'screen', 300, { state: 'reserved' });
    await addUsage(db, 'review', 4000);
    await addUsage(db, 'review', 5000);

    const spend = await searchSpend(db, NOW);
    expect(spend).toEqual({ month: '2026-12', parse: 10, screen: 500, review: 9000, total: 9510, limitUsd: 25 });
    expect(spend.total).toBe(await monthSpend(db, '2026-12'));
  });

  it('takes the UTC month of the moment', async () => {
    await addUsage(db, 'screen', 1, { month: '2026-11' });
    await addUsage(db, 'screen', 2);
    await addUsage(db, 'screen', 4, { month: '2027-01' });

    expect((await searchSpend(db, at('2026-11-30T23:59:59.999Z'))).total).toBe(1);
    expect((await searchSpend(db, at('2026-12-01T00:00:00.000Z'))).total).toBe(2);
    expect((await searchSpend(db, at('2026-12-31T23:59:59.999Z'))).total).toBe(2);
    expect((await searchSpend(db, at('2027-01-01T00:00:00.000Z'))).total).toBe(4);
  });
});

describe('requests', () => {
  it('lists all of them: active, paused, archived, the newest first', async () => {
    const archived = await addRequest(db, 'Archived', 'archived');
    const oldActive = await addRequest(db, 'Old');
    const paused = await addRequest(db, 'Paused', 'paused');
    const newActive = await addRequest(db, 'New');

    const { requests } = await searchStats(db, NOW);
    expect(requests.map((r) => r.id)).toEqual([newActive, oldActive, paused, archived]);
    expect(requests[0]).toEqual({
      id: newActive,
      title: 'New',
      kind: 'other',
      state: 'active',
      reviewed: 0,
      fits: 0,
      maybe: 0,
      no: 0,
      good: 0,
      bad: 0,
      rescued: 0,
      costMicroUsd: 0,
    });
  });

  it('does not multiply numbers across days, sources, pairs and spending', async () => {
    const one = await addSource(db, 'One');
    const two = await addSource(db, 'Two');
    const request = await addRequest(db, 'Sofa');
    for (const day of ['2026-10-01', DAY]) {
      for (const source of [one, two]) {
        await countForRequest(db, db.roomId, day, source, request, { reviewed: 6, fits: 1, maybe: 2, no: 3 });
      }
    }
    await addMatch(db, request, one, { verdict: 'fits', rating: 'good' });
    await addMatch(db, request, two, { verdict: 'maybe', rating: 'good', hidden: true });
    await addMatch(db, request, two, { verdict: 'fits', rating: 'bad' });
    await addMatch(db, request, one, { verdict: 'fits' });
    await addUsage(db, 'parse', 100, { requestId: request, month: '2026-10' });
    await addUsage(db, 'review', 20, { requestId: request });
    await addUsage(db, 'review', 3, { requestId: request, state: 'reserved' });
    await addUsage(db, 'screen', 5000);
    // a second request with its own numbers: each row must get only its own
    const other = await addRequest(db, 'Table');
    await countForRequest(db, db.roomId, DAY, one, other, { reviewed: 17, fits: 7, maybe: 1, no: 9 });
    await addMatch(db, other, one, { verdict: 'no', rating: 'good' });
    await addMatch(db, other, one, { verdict: 'fits', rating: 'bad' });
    await addMatch(db, other, two, { verdict: 'maybe', rating: 'bad' });
    await addMatch(db, other, two, { verdict: 'no', rating: 'bad' });
    await addUsage(db, 'parse', 40, { requestId: other });
    await addUsage(db, 'review', 7, { requestId: other });

    const { requests } = await searchStats(db, NOW);
    const row = { kind: 'other', state: 'active' };
    expect(requests).toEqual([
      { ...row, id: other, title: 'Table', reviewed: 17, fits: 7, maybe: 1, no: 9, good: 1, bad: 3, rescued: 1, costMicroUsd: 47 },
      { ...row, id: request, title: 'Sofa', reviewed: 24, fits: 4, maybe: 8, no: 12, good: 2, bad: 1, rescued: 0, costMicroUsd: 123 },
    ]);
  });

  it('counts as rescued the good ones the program had not offered', async () => {
    const source = await addSource(db, 'One');
    const request = await addRequest(db, 'Sofa');
    await addMatch(db, request, source, { verdict: 'no', rating: 'good' });
    await addMatch(db, request, source, { reason: 'manual', verdict: 'fits', rating: 'good' });
    await addMatch(db, request, source, { reason: 'manual', rating: 'good' });
    await addMatch(db, request, source, { verdict: 'fits', rating: 'good' });
    await addMatch(db, request, source, { reason: 'manual', verdict: 'no', rating: 'bad' });
    await addMatch(db, request, source, { verdict: 'no' });

    const { requests } = await searchStats(db, NOW);
    expect(requests[0]).toMatchObject({ good: 4, bad: 1, rescued: 3 });
  });
});

describe('sourceStats', () => {
  it('sums all days and requests without multiplying', async () => {
    const source = await addSource(db, 'Group', 'https://example.org/g');
    const sofa = await addRequest(db, 'Sofa');
    const house = await addRequest(db, 'House');
    for (const day of ['2026-10-01', DAY]) {
      await countForSource(db, db.roomId, day, source, {
        received: 10,
        repeats: 1,
        dropped: 2,
        screenedOut: 3,
        expired: 4,
      });
      await countForRequest(db, db.roomId, day, source, sofa, { reviewed: 5, fits: 1, maybe: 2, no: 2 });
      await countForRequest(db, db.roomId, day, source, house, { reviewed: 3, fits: 3 });
    }
    const other = await addSource(db, 'Board');
    await countForSource(db, db.roomId, DAY, other, {
      received: 7,
      repeats: 5,
      dropped: 1,
      screenedOut: 9,
      expired: 3,
    });
    await countForRequest(db, db.roomId, DAY, other, sofa, { reviewed: 6, fits: 2, maybe: 3, no: 1 });
    await countForRequest(db, db.roomId, DAY, other, house, { reviewed: 2, fits: 2 });

    const expected = [
      {
        id: source,
        title: 'Group',
        url: 'https://example.org/g',
        kind: 'manual',
        received: 20,
        repeats: 2,
        dropped: 4,
        screenedOut: 6,
        expired: 8,
        findings: 12,
      },
      {
        id: other,
        title: 'Board',
        url: null,
        kind: 'manual',
        received: 7,
        repeats: 5,
        dropped: 1,
        screenedOut: 9,
        expired: 3,
        findings: 7,
      },
    ];
    expect(await sourceStats(db)).toEqual(expected);
    expect((await searchStats(db, NOW)).sources).toEqual(expected);
  });

  it('orders by received, then by title, and keeps a source without numbers', async () => {
    const quiet = await addSource(db, 'Quiet');
    const beta = await addSource(db, 'Beta');
    const alpha = await addSource(db, 'Alpha');
    const big = await addSource(db, 'Zulu');
    await countForSource(db, db.roomId, DAY, beta, { received: 2 });
    await countForSource(db, db.roomId, DAY, alpha, { received: 2 });
    await countForSource(db, db.roomId, DAY, big, { received: 9 });

    const sources = await sourceStats(db);
    expect(sources.map((s) => s.id)).toEqual([big, alpha, beta, quiet]);
    expect(sources[3]).toMatchObject({
      url: null,
      received: 0,
      repeats: 0,
      dropped: 0,
      screenedOut: 0,
      expired: 0,
      findings: 0,
    });
  });
});

describe('weeks', () => {
  let source: number;
  let request: number;

  beforeEach(async () => {
    source = await addSource(db, 'One');
    request = await addRequest(db, 'Sofa');
  });

  const weeks = async () => (await searchStats(db, NOW)).weeks;

  it('splits the ratings of the findings by verdict', async () => {
    await addMatch(db, request, source, { verdict: 'fits', rating: 'good' });
    await addMatch(db, request, source, { verdict: 'fits', rating: 'good', ratedAt: at('2026-12-28T01:00:00.000Z') });
    await addMatch(db, request, source, { verdict: 'fits', rating: 'bad' });
    await addMatch(db, request, source, { verdict: 'maybe', rating: 'good' });
    await addMatch(db, request, source, { verdict: 'maybe', rating: 'bad' });
    await addMatch(db, request, source, { verdict: 'maybe', rating: 'bad' });
    await addMatch(db, request, source, { verdict: 'fits' });
    await addMatch(db, request, source, { verdict: 'no', rating: 'bad' });

    expect((await weeks())[7]).toEqual({
      week: '2026-12-28',
      fitsGood: 2,
      fitsBad: 1,
      maybeGood: 1,
      maybeBad: 2,
      rescued: 0,
    });
  });

  it('keeps the rescued and the hand-found out of the share of findings', async () => {
    await addMatch(db, request, source, { verdict: 'no', rating: 'good' });
    await addMatch(db, request, source, { reason: 'manual', verdict: 'fits', rating: 'good' });
    await addMatch(db, request, source, { reason: 'manual', verdict: 'maybe', rating: 'bad' });

    expect((await weeks())[7]).toEqual({ week: '2026-12-28', ...emptyWeek, rescued: 2 });
  });

  it('starts a week on Monday 00:00 UTC', async () => {
    await addMatch(db, request, source, { verdict: 'fits', rating: 'good', ratedAt: at('2026-12-27T23:59:59.999Z') });
    await addMatch(db, request, source, { verdict: 'fits', rating: 'bad', ratedAt: at('2026-12-28T00:00:00.000Z') });

    const result = await weeks();
    expect(result[6]).toMatchObject({ week: '2026-12-21', fitsGood: 1, fitsBad: 0 });
    expect(result[7]).toMatchObject({ week: '2026-12-28', fitsGood: 0, fitsBad: 1 });
  });

  it('reaches back to the Monday of the eighth week and no further', async () => {
    await addMatch(db, request, source, { verdict: 'fits', rating: 'good', ratedAt: FIRST_MONDAY });
    await addMatch(db, request, source, { verdict: 'fits', rating: 'bad', ratedAt: FIRST_MONDAY - 1 });

    const result = await weeks();
    expect(result).toHaveLength(8);
    expect(result[0]).toEqual({ week: '2026-11-09', ...emptyWeek, fitsGood: 1 });
    expect(result.reduce((sum, w) => sum + w.fitsBad, 0)).toBe(0);
  });

  it('counts the current week from its Monday to its Sunday', async () => {
    await addMatch(db, request, source, { verdict: 'fits', rating: 'good' });
    for (const now of ['2026-12-28T00:00:00.000Z', '2027-01-03T23:59:59.999Z']) {
      expect((await searchStats(db, at(now))).weeks[7]).toMatchObject({ week: '2026-12-28', fitsGood: 1 });
    }
  });
});

describe('two rooms', () => {
  it('do not see each other\'s numbers', async () => {
    const base: BaseDb = await createBaseTestDb();
    const a = await addTestRoom(base, 'A');
    const b = await addTestRoom(base, 'B');
    for (const [d, n] of [
      [a, 1],
      [b, 100],
    ] as const) {
      const source = await addSource(d, `Source ${n}`);
      const request = await addRequest(d, `Request ${n}`);
      await countForSource(d, d.roomId, DAY, source, { received: n });
      await countForRequest(d, d.roomId, DAY, source, request, { reviewed: n, fits: n });
      await addMatch(d, request, source, { verdict: 'fits', rating: 'good' });
      await addUsage(d, 'review', n, { requestId: request });
      const source2 = await addSource(d, `Second source ${n}`);
      const request2 = await addRequest(d, `Second request ${n}`);
      await countForSource(d, d.roomId, DAY, source2, { received: 3 * n });
      await countForRequest(d, d.roomId, DAY, source2, request2, { reviewed: 7 * n, fits: 5 * n });
      await addMatch(d, request2, source2, { verdict: 'maybe', rating: 'bad' });
      await addUsage(d, 'review', 4 * n, { requestId: request2 });
    }
    await setSearchSettings(b, { enabled: true, monthlyLimitUsd: 7 });

    const stats = await searchStats(a, NOW);
    expect(stats.spend).toMatchObject({ review: 5, total: 5, limitUsd: null });
    expect(stats.requests).toEqual([
      expect.objectContaining({ title: 'Second request 1', reviewed: 7, fits: 5, good: 0, bad: 1, costMicroUsd: 4 }),
      expect.objectContaining({ title: 'Request 1', reviewed: 1, fits: 1, good: 1, bad: 0, costMicroUsd: 1 }),
    ]);
    expect(stats.sources).toEqual([
      expect.objectContaining({ title: 'Second source 1', received: 3, findings: 5 }),
      expect.objectContaining({ title: 'Source 1', received: 1, findings: 1 }),
    ]);
    expect(stats.weeks[7]).toMatchObject({ fitsGood: 1, maybeBad: 1 });
  });
});
