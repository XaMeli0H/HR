import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BaseDb, Db } from '@/db';
import { searchItems, searchMatches, searchRequests, searchSources, users } from '@/db/schema';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import { cleanupSearch } from './cleanup';
import { DAY_MS, FINDING_TTL_MS, RATING_REASON_MAX } from './const';
import { getExamples } from './examples';
import {
  FINDINGS_PAGE,
  findingCounts,
  hasAdverts,
  hideMatch,
  listFindings,
  listNewFindings,
  listRejected,
  promoteItem,
  rateMatch,
  REJECTED_PAGE,
  type FindingsNarrow,
  type FindingsShow,
  type RejectedFilter,
} from './findings';
import { searchStats } from './stats';
import { foldText } from './text';

const NOW = Date.UTC(2026, 11, 29, 12);
const LATER = NOW + DAY_MS;

let base: BaseDb;
let a: Db;
let b: Db;
let userA: number;
let userB: number;
let sourceA: number;
let sourceB: number;
let requestA: number;
let requestB: number;
let serial = 0;

async function addUser(db: Db, name: string): Promise<number> {
  const [row] = await db
    .insert(users)
    .values({ login: name.toLowerCase(), name, passwordHash: 'x', roomId: db.roomId })
    .returning({ id: users.id });
  return row.id;
}

async function addSource(db: Db, title: string): Promise<number> {
  const [row] = await db
    .insert(searchSources)
    .values({ roomId: db.roomId, kind: 'manual', externalId: title.toLowerCase(), title, createdAt: NOW })
    .returning({ id: searchSources.id });
  return row.id;
}

async function addRequest(db: Db, title: string, extra: Partial<typeof searchRequests.$inferInsert> = {}): Promise<number> {
  const [row] = await db
    .insert(searchRequests)
    .values({
      roomId: db.roomId,
      kind: 'other',
      title,
      text: title,
      brief: { looking: title, author: '', geography: '', languages: '', extract: [] },
      createdAt: NOW,
      updatedAt: NOW,
      ...extra,
    })
    .returning({ id: searchRequests.id });
  return row.id;
}

type ItemExtra = Partial<typeof searchItems.$inferInsert>;

/** A first advert the screen has already been through. */
async function addItem(db: Db, sourceId: number, extra: ItemExtra = {}): Promise<number> {
  serial += 1;
  const text = extra.text === undefined ? `Advert number ${serial}` : extra.text;
  const [row] = await db
    .insert(searchItems)
    .values({
      roomId: db.roomId,
      sourceId,
      externalId: `e${serial}`,
      receivedAt: NOW - DAY_MS,
      textHash: `h${serial}`,
      screenState: 'done',
      expiresAt: NOW + 10 * DAY_MS,
      ...extra,
      text,
      folded: text === null ? null : foldText(text),
    })
    .returning({ id: searchItems.id });
  return row.id;
}

type MatchExtra = Partial<typeof searchMatches.$inferInsert>;

/** A reviewed pair that fits, unless told otherwise. */
async function addMatch(db: Db, requestId: number, itemId: number, extra: MatchExtra = {}): Promise<number> {
  const [row] = await db
    .insert(searchMatches)
    .values({
      roomId: db.roomId,
      requestId,
      itemId,
      reason: 'screen',
      state: 'done',
      verdict: 'fits',
      requestVersion: 1,
      createdAt: NOW,
      reviewedAt: NOW,
      expiresAt: NOW + 30 * DAY_MS,
      ...extra,
    })
    .returning({ id: searchMatches.id });
  return row.id;
}

/** A finding of request A with an advert of its own. */
async function addFinding(match: MatchExtra = {}, item: ItemExtra = {}) {
  const itemId = await addItem(a, sourceA, item);
  return { itemId, matchId: await addMatch(a, requestA, itemId, match) };
}

async function matchRow(id: number) {
  const [row] = await base.select().from(searchMatches).where(and(eq(searchMatches.id, id), eq(searchMatches.roomId, a.roomId)));
  return row;
}

async function pairRows(db: Db, itemId: number) {
  return db.select().from(searchMatches).where(and(eq(searchMatches.roomId, db.roomId), eq(searchMatches.itemId, itemId)));
}

/** The first page of a tab. */
const found = async ({ show = 'new', ...narrow }: FindingsNarrow & { show?: FindingsShow } = {}, db: Db = a) => {
  const { rows } =
    show === 'new' ? await listNewFindings(db, narrow, null, NOW) : await listFindings(db, { ...narrow, show }, 1, NOW);
  return rows.map((row) => row.id);
};
const rejected = async (filter: RejectedFilter = {}, db: Db = a) =>
  (await listRejected(db, filter, null, NOW)).rows.map((row) => row.itemId);

beforeEach(async () => {
  base = await createBaseTestDb();
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
  userA = await addUser(a, 'Anna');
  userB = await addUser(b, 'Boris');
  sourceA = await addSource(a, 'Group');
  sourceB = await addSource(b, 'Other group');
  requestA = await addRequest(a, 'Flat');
  requestB = await addRequest(b, 'Welder');
});

describe('the lists of findings', () => {
  it('takes reviewed fits and maybe, and whatever a person has rated', async () => {
    const fits = await addFinding();
    const maybe = await addFinding({ verdict: 'maybe' });
    await addFinding({ verdict: 'no' });
    await addFinding({ state: 'waiting' });
    await addFinding({ state: 'error', verdict: null });
    const rated = { ratedAt: NOW, expiresAt: null };
    const taken = await addFinding({ ...rated, state: 'waiting', verdict: null, rating: 'good' });
    const goodAnyway = await addFinding({ ...rated, verdict: 'no', rating: 'good' });
    const notReviewed = await addFinding({ ...rated, state: 'waiting', verdict: null, rating: 'bad' });
    const badIndeed = await addFinding({ ...rated, verdict: 'no', rating: 'bad' });

    expect((await found()).sort()).toEqual([fits.matchId, maybe.matchId].sort());
    expect(await found({ show: 'good' })).toEqual([goodAnyway.matchId, taken.matchId]);
    expect(await found({ show: 'bad' })).toEqual([badIndeed.matchId, notReviewed.matchId]);
  });

  it('keeps a finding whose advert has run out, and drops one that has run out itself', async () => {
    const alive = await addFinding({}, { expiresAt: NOW - 1 });
    await addFinding({ expiresAt: NOW });
    await addFinding({ expiresAt: NOW - 1, rating: 'good' });

    expect(await found()).toEqual([alive.matchId]);
    expect(await found({ show: 'good' })).toEqual([]);
  });

  it('splits by rating and the hidden flag', async () => {
    const fresh = await addFinding();
    const good = await addFinding({ rating: 'good', ratedAt: NOW, expiresAt: null });
    const bad = await addFinding({ rating: 'bad', ratedAt: NOW, expiresAt: null });
    const hiddenNew = await addFinding({ hidden: true });
    const hiddenGood = await addFinding({ hidden: true, rating: 'good', ratedAt: NOW + 1, expiresAt: null });

    expect(await found()).toEqual([fresh.matchId]);
    expect(await found({ show: 'good' })).toEqual([good.matchId]);
    expect(await found({ show: 'bad' })).toEqual([bad.matchId]);
    expect(await found({ show: 'hidden' })).toEqual([hiddenGood.matchId, hiddenNew.matchId]);
  });

  it('narrows by request and by verdict', async () => {
    const other = await addRequest(a, 'Room');
    const fits = await addFinding();
    const maybe = await addFinding({ verdict: 'maybe' });
    const elsewhere = await addMatch(a, other, await addItem(a, sourceA));

    expect((await found({ requestId: other }))).toEqual([elsewhere]);
    expect(await found({ requestId: requestA, verdict: 'maybe' })).toEqual([maybe.matchId]);
    expect((await found({ verdict: 'fits' })).sort()).toEqual([fits.matchId, elsewhere].sort());
  });

  it('orders all but the new ones by the time of the rating, or of the review without one', async () => {
    const early = await addFinding({ hidden: true, rating: 'bad', ratedAt: NOW - 10, reviewedAt: NOW + 10 });
    const unrated = await addFinding({ hidden: true, reviewedAt: NOW - 5 });
    const late = await addFinding({ hidden: true, rating: 'good', ratedAt: NOW, reviewedAt: NOW - 100 });
    const tie = await addFinding({ hidden: true, reviewedAt: NOW - 5 });

    expect(await found({ show: 'hidden' })).toEqual([late, tie, unrated, early].map((row) => row.matchId));
  });

  it('reads the pages in the database and clamps the number', async () => {
    for (let i = 0; i < FINDINGS_PAGE + 2; i++) await addFinding({ rating: 'good', ratedAt: NOW + i, score: i });

    const first = await listFindings(a, { show: 'good' }, 1, NOW);
    expect(first).toMatchObject({ total: FINDINGS_PAGE + 2, page: 1, pageCount: 2 });
    expect(first.rows).toHaveLength(FINDINGS_PAGE);
    const beyond = await listFindings(a, { show: 'good' }, 99, NOW);
    expect(beyond.page).toBe(2);
    expect(beyond.rows.map((row) => row.score)).toEqual([1, 0]);
    expect((await listFindings(a, { show: 'good' }, Number.NaN, NOW)).page).toBe(1);
    expect((await listFindings(a, { show: 'good' }, -3, NOW)).page).toBe(1);
    expect(await listFindings(a, { show: 'bad' }, 4, NOW)).toEqual({ rows: [], total: 0, page: 1, pageCount: 1 });
  });

  it('gives the whole finding', async () => {
    const answers = [{ conditionId: 1, kind: 'must' as const, text: 'Two rooms', answer: 'yes' as const, quote: '2 rooms' }];
    const { itemId, matchId } = await addFinding(
      {
        score: 70,
        explanation: 'why',
        toClarify: 'price',
        answers,
        facts: [{ key: 'price', value: '300' }],
        contacts: [{ type: 'phone', value: '+37360000000' }],
        rating: 'good',
        ratingReason: 'nice',
        ratedByUserId: userA,
        ratedAt: NOW,
        expiresAt: null,
      },
      { authorName: 'Ion', url: 'https://example.com/1', postedAt: NOW - 2 * DAY_MS, similar: true },
    );

    const [finding] = (await listFindings(a, { show: 'good' }, 1, NOW)).rows;
    expect(finding).toEqual({
      id: matchId,
      itemId,
      request: { id: requestA, title: 'Flat', kind: 'other', state: 'active' },
      reason: 'screen',
      state: 'done',
      verdict: 'fits',
      score: 70,
      explanation: 'why',
      toClarify: 'price',
      answers,
      facts: [{ key: 'price', value: '300' }],
      contacts: [{ type: 'phone', value: '+37360000000' }],
      rating: 'good',
      ratingReason: 'nice',
      ratedByName: 'Anna',
      ratedAt: NOW,
      hidden: false,
      outdated: false,
      text: expect.stringContaining('Advert number'),
      authorName: 'Ion',
      url: 'https://example.com/1',
      postedAt: NOW - 2 * DAY_MS,
      receivedAt: NOW - DAY_MS,
      source: { id: sourceA, title: 'Group', url: null, kind: 'manual' },
      otherSources: 0,
      similar: true,
    });
  });

  it('gives empty lists and an empty text for what is not there yet', async () => {
    await addFinding({ state: 'waiting', verdict: null, rating: 'good', requestVersion: null }, { text: null });

    const [finding] = (await listFindings(a, { show: 'good' }, 1, NOW)).rows;
    expect(finding).toMatchObject({ answers: [], facts: [], contacts: [], text: '', ratedByName: null, outdated: false });
  });

  it('marks a review made under older conditions', async () => {
    const changed = await addRequest(a, 'Changed', { version: 3 });
    await addMatch(a, changed, await addItem(a, sourceA), { requestVersion: 2 });

    expect((await listNewFindings(a, {}, null, NOW)).rows[0].outdated).toBe(true);
  });

  it('counts the other sources that brought the same advert, each once', async () => {
    const { itemId } = await addFinding();
    const second = await addSource(a, 'Second');
    const third = await addSource(a, 'Third');
    for (const source of [sourceA, second, second, third]) await addItem(a, source, { sameAsId: itemId, text: null });

    expect((await listNewFindings(a, {}, null, NOW)).rows[0].otherSources).toBe(2);
  });
});

describe('listNewFindings', () => {
  it('orders by verdict, score, review time and id', async () => {
    const maybe = await addFinding({ verdict: 'maybe', score: 99 });
    const noScore = await addFinding({ score: null, reviewedAt: NOW + 5 });
    const low = await addFinding({ score: 10 });
    const highFirst = await addFinding({ score: 80 });
    const highSecond = await addFinding({ score: 80 });
    const highOld = await addFinding({ score: 80, reviewedAt: NOW - 1 });

    expect(await found()).toEqual(
      [highSecond, highFirst, highOld, low, noScore, maybe].map((row) => row.matchId),
    );
  });

  describe('read page after page', () => {
    /** Best first: 25 with the same score, then 20 without any. */
    let ids: number[];
    const page = async (after: number | null) => {
      const { rows, ...rest } = await listNewFindings(a, {}, after, NOW);
      return { ids: rows.map((row) => row.id), ...rest };
    };

    beforeEach(async () => {
      ids = [];
      for (let i = 0; i < 45; i++) ids.unshift((await addFinding({ score: i < 20 ? null : 50 })).matchId);
    });

    it('goes through equal and missing scores without a gap or a repeat', async () => {
      expect(await page(null)).toEqual({ ids: ids.slice(0, 20), total: 45, next: ids[19], fromStart: true });
      expect(await page(ids[19])).toEqual({ ids: ids.slice(20, 40), total: 45, next: ids[39], fromStart: false });
      expect(await page(ids[39])).toEqual({ ids: ids.slice(40), total: 45, next: null, fromStart: false });
    });

    it('skips nothing when the cards shown have been rated and hidden meanwhile', async () => {
      for (const id of ids.slice(0, 15)) await rateMatch(a, id, 'good', null, userA, NOW);
      for (const id of ids.slice(15, 20)) await hideMatch(a, id, true);

      expect(await page(ids[19])).toEqual({ ids: ids.slice(20, 40), total: 25, next: ids[39], fromStart: false });
    });

    it('goes on from a card that is no finding any more', async () => {
      await a
        .update(searchMatches)
        .set({ expiresAt: NOW })
        .where(and(eq(searchMatches.id, ids[19]), eq(searchMatches.roomId, a.roomId)));

      expect(await page(ids[19])).toMatchObject({ ids: ids.slice(20, 40), fromStart: false });
    });

    it('says how many are left when nothing follows', async () => {
      expect(await page(ids[44])).toEqual({ ids: [], total: 45, next: null, fromStart: false });
    });

    it('starts over when the card is gone or belongs to another room', async () => {
      const theirs = await addMatch(b, requestB, await addItem(b, sourceB));
      expect(await page(theirs)).toEqual({ ids: ids.slice(0, 20), total: 45, next: ids[19], fromStart: true });

      await a.delete(searchMatches).where(and(eq(searchMatches.id, ids[19]), eq(searchMatches.roomId, a.roomId)));
      expect(await page(ids[19])).toMatchObject({ ids: [...ids.slice(0, 19), ids[20]], total: 44, fromStart: true });
    });
  });

  it('keeps the order of verdict, score and review time when they are mixed over the pages', async () => {
    const mixed = [];
    for (let i = 0; i < 2 * FINDINGS_PAGE + 5; i++) {
      // None of the three grows with the id.
      const verdict = i % 3 === 0 ? ('maybe' as const) : ('fits' as const);
      const score = [50, null, 80, 10][i % 4];
      const reviewedAt = NOW + ((i * 7) % 5);
      const { matchId } = await addFinding({ verdict, score, reviewedAt });
      mixed.push({ id: matchId, fits: verdict === 'fits' ? 1 : 0, score: score ?? -1, reviewedAt });
    }
    const whole = mixed
      .sort((x, y) => y.fits - x.fits || y.score - x.score || y.reviewedAt - x.reviewedAt || y.id - x.id)
      .map((row) => row.id);

    const paged: number[] = [];
    let after: number | null = null;
    do {
      const list = await listNewFindings(a, {}, after, NOW);
      paged.push(...list.rows.map((row) => row.id));
      after = list.next;
    } while (after !== null && paged.length <= whole.length);

    expect(paged).toEqual(whole);
  });

  it('keeps to the request and the verdict on every page', async () => {
    const other = await addRequest(a, 'Room');
    const wanted: number[] = [];
    for (let i = 0; i < FINDINGS_PAGE + 1; i++) {
      await addFinding({ verdict: 'maybe' });
      wanted.unshift(await addMatch(a, other, await addItem(a, sourceA), { verdict: 'maybe' }));
    }
    await addMatch(a, other, await addItem(a, sourceA));

    const narrow = { requestId: other, verdict: 'maybe' } as const;
    const first = await listNewFindings(a, narrow, null, NOW);
    expect(first).toMatchObject({ total: FINDINGS_PAGE + 1, next: wanted[FINDINGS_PAGE - 1] });
    const second = await listNewFindings(a, narrow, first.next, NOW);
    expect(second).toMatchObject({ total: FINDINGS_PAGE + 1, next: null });
    expect([...first.rows, ...second.rows].map((row) => row.id)).toEqual(wanted);
  });
});

describe('findingCounts', () => {
  it('counts each request by where the finding is shown', async () => {
    const other = await addRequest(a, 'Room');
    await addRequest(a, 'Empty');
    await addFinding();
    await addFinding();
    await addFinding({ rating: 'good', expiresAt: null });
    await addFinding({ rating: 'bad' });
    await addFinding({ rating: 'bad', hidden: true });
    await addFinding({ verdict: 'no' });
    await addFinding({ expiresAt: NOW });
    await addMatch(a, other, await addItem(a, sourceA), { hidden: true });

    expect(await findingCounts(a, NOW)).toEqual(
      new Map([
        [requestA, { new: 2, good: 1, bad: 1, hidden: 1 }],
        [other, { new: 0, good: 0, bad: 0, hidden: 1 }],
      ]),
    );
  });
});

describe('listRejected', () => {
  it('shows screened first adverts that are still kept and found nothing', async () => {
    const screenedOut = await addItem(a, sourceA);
    const gaveUp = await addItem(a, sourceA, { screenState: 'error', receivedAt: NOW });
    await addItem(a, sourceA, { screenState: 'waiting' });
    await addItem(a, sourceA, { screenState: 'taken' });
    await addItem(a, sourceA, { expiresAt: NOW });
    await addItem(a, sourceA, { sameAsId: screenedOut, text: null });
    await addFinding();

    const page = await listRejected(a, {}, null, NOW);
    expect(page.rows.map((row) => [row.itemId, row.failed, row.reviews])).toEqual([
      [gaveUp, true, []],
      [screenedOut, false, []],
    ]);
  });

  it('gives the advert with what the reviews said', async () => {
    const other = await addRequest(a, 'Room');
    const itemId = await addItem(a, sourceA, { authorName: 'Ion', url: 'https://example.com/2', postedAt: NOW - 5 });
    const second = await addSource(a, 'Second');
    await addItem(a, second, { sameAsId: itemId, text: null });
    const failed = await addMatch(a, other, itemId, { state: 'error', verdict: null });
    const turnedDown = await addMatch(a, requestA, itemId, { verdict: 'no', explanation: 'no rooms' });

    const [row] = (await listRejected(a, {}, null, NOW)).rows;
    expect(row).toEqual({
      itemId,
      text: expect.stringContaining('Advert number'),
      authorName: 'Ion',
      url: 'https://example.com/2',
      postedAt: NOW - 5,
      receivedAt: NOW - DAY_MS,
      source: { id: sourceA, title: 'Group', url: null, kind: 'manual' },
      otherSources: 1,
      similar: false,
      failed: false,
      reviews: [
        { matchId: turnedDown, requestId: requestA, requestTitle: 'Flat', state: 'done', explanation: 'no rooms' },
        { matchId: failed, requestId: other, requestTitle: 'Room', state: 'error', explanation: null },
      ],
    });
  });

  it('holds back an advert with a pair still waiting for review', async () => {
    const other = await addRequest(a, 'Room');
    const waiting = await addItem(a, sourceA);
    await addMatch(a, requestA, waiting, { verdict: 'no' });
    await addMatch(a, other, waiting, { state: 'waiting', verdict: null });
    const taken = await addItem(a, sourceA);
    await addMatch(a, requestA, taken, { state: 'taken', verdict: null });

    expect(await rejected()).toEqual([]);
    expect(await rejected({ requestId: requestA })).toEqual([waiting]);
  });

  it('does not wait for the review of an archived request', async () => {
    const archived = await addRequest(a, 'Archived', { state: 'archived' });
    const itemId = await addItem(a, sourceA);
    await addMatch(a, requestA, itemId, { verdict: 'no' });
    await addMatch(a, archived, itemId, { state: 'waiting', verdict: null });

    expect(await rejected()).toEqual([itemId]);
    expect(await rejected({ requestId: requestA })).toEqual([itemId]);
  });

  it('waits for the review of a paused request', async () => {
    const paused = await addRequest(a, 'Paused', { state: 'paused' });
    const itemId = await addItem(a, sourceA);
    await addMatch(a, requestA, itemId, { verdict: 'no' });
    await addMatch(a, paused, itemId, { state: 'waiting', verdict: null });

    expect(await rejected()).toEqual([]);
  });

  it('shows a finding of one request among the rejected of another only under its filter', async () => {
    const other = await addRequest(a, 'Room');
    const itemId = await addItem(a, sourceA, { seenBy: [requestA, other] });
    await addMatch(a, requestA, itemId);

    expect(await rejected()).toEqual([]);
    expect(await rejected({ requestId: requestA })).toEqual([]);
    expect(await rejected({ requestId: other })).toEqual([itemId]);
  });

  it('takes for a request what was reviewed and turned down or only screened for it', async () => {
    const other = await addRequest(a, 'Room');
    const turnedDown = await addItem(a, sourceA, { receivedAt: NOW - 1 });
    const match = await addMatch(a, requestA, turnedDown, { verdict: 'no' });
    await addMatch(a, other, turnedDown, { verdict: 'no' });
    const failed = await addItem(a, sourceA, { receivedAt: NOW - 2 });
    await addMatch(a, requestA, failed, { state: 'error', verdict: null });
    const screened = await addItem(a, sourceA, { receivedAt: NOW - 3, seenBy: [other, requestA] });
    const elsewhere = await addItem(a, sourceA, { seenBy: [other] });
    await addMatch(a, other, elsewhere, { verdict: 'no' });
    await addItem(a, sourceA);

    const page = await listRejected(a, { requestId: requestA }, null, NOW);
    expect(page.rows.map((row) => row.itemId)).toEqual([turnedDown, failed, screened]);
    expect(page.total).toBe(3);
    expect(page.rows[0].reviews.map((review) => review.matchId)).toEqual([match]);
  });

  it('looks for every word, folded, taking % _ and \\ literally', async () => {
    const flat = await addItem(a, sourceA, { text: 'Сдаётся КВАРТИРА в центре, скидка 10%', receivedAt: NOW });
    const snake = await addItem(a, sourceA, { text: 'write to ivan_petrov, path c:\\flat' });
    await addItem(a, sourceA, { text: 'Сдается дом, 100 евро, ivanXpetrov' });

    expect(await rejected({ query: 'квартира СДАЁТСЯ' })).toEqual([flat]);
    expect(await rejected({ query: '10%' })).toEqual([flat]);
    expect(await rejected({ query: 'ivan_petrov' })).toEqual([snake]);
    expect(await rejected({ query: 'c:\\flat' })).toEqual([snake]);
    expect(await rejected({ query: 'квартира гараж' })).toEqual([]);
    expect(await rejected({ query: '   ' })).toHaveLength(3);
  });

  it('is not put off by the punctuation of the query', async () => {
    const cook = await addItem(a, sourceA, { text: 'Ищу работу: повар Кишинёв, опыт 5 лет, с.р.л «Bon»' });
    await addItem(a, sourceA, { text: 'Требуется водитель в Бельцы' });

    const queries = ['повар, Кишинёв', 'повар,Кишинёв', '«Повар» Кишинёв.', 'повар — Кишинёв', 'повар—Кишинёв', '(повар): с.р.л.'];
    for (const query of queries) expect(await rejected({ query }), query).toEqual([cook]);
    // The second advert has all three letters, but not the word.
    expect(await rejected({ query: 'с.р.л' })).toEqual([cook]);
  });

  it('takes a query of signs alone as an empty one', async () => {
    await addItem(a, sourceA);
    await addItem(a, sourceA);

    for (const query of ['—', '« »', '..., !?', '%']) expect(await rejected({ query }), query).toHaveLength(2);
  });

  it('uses no more than ten words of the query, not counting the signs', async () => {
    const item = await addItem(a, sourceA, { text: 'one two three four five six seven eight nine ten' });

    expect(await rejected({ query: 'one two three four five six seven eight nine ten absent' })).toEqual([item]);
    expect(await rejected({ query: 'one - two - three - four - five - absent' })).toEqual([]);
  });

  describe('read page after page', () => {
    /** The newest first. They came eight at a time, so that a page ends among adverts of one moment. */
    let ids: number[];
    const page = async (after: number | null) => {
      const { rows, ...rest } = await listRejected(a, {}, after, NOW);
      return { ids: rows.map((row) => row.itemId), ...rest };
    };

    beforeEach(async () => {
      ids = [];
      for (let i = 0; i < 120; i++) ids.unshift(await addItem(a, sourceA, { receivedAt: NOW - DAY_MS + Math.floor(i / 8) }));
    });

    it('goes from the newest to the oldest without a gap or a repeat', async () => {
      expect(await page(null)).toEqual({ ids: ids.slice(0, 50), total: 120, next: ids[49], fromStart: true });
      expect(await page(ids[49])).toEqual({ ids: ids.slice(50, 100), total: 120, next: ids[99], fromStart: false });
      expect(await page(ids[99])).toEqual({ ids: ids.slice(100), total: 120, next: null, fromStart: false });
    });

    it('skips nothing when ten of those shown have been taken, the last one too', async () => {
      for (const id of ids.slice(40, 50)) await promoteItem(a, id, requestA, userA, NOW);

      expect(await page(ids[49])).toEqual({ ids: ids.slice(50, 100), total: 110, next: ids[99], fromStart: false });
      expect((await page(ids[99])).ids).toEqual(ids.slice(100));
    });

    it('skips and repeats nothing when new ones come in between the pages', async () => {
      for (const id of ids.slice(0, 10)) await promoteItem(a, id, requestA, userA, NOW);
      for (let i = 0; i < 15; i++) await addItem(a, sourceA, { receivedAt: NOW });

      expect(await page(ids[49])).toEqual({ ids: ids.slice(50, 100), total: 125, next: ids[99], fromStart: false });
      expect((await page(ids[99])).ids).toEqual(ids.slice(100));
    });

    it('goes on from an advert that has run out', async () => {
      await a
        .update(searchItems)
        .set({ expiresAt: NOW })
        .where(and(eq(searchItems.id, ids[49]), eq(searchItems.roomId, a.roomId)));

      expect(await page(ids[49])).toMatchObject({ ids: ids.slice(50, 100), total: 119, fromStart: false });
    });

    it('starts over when the advert is gone or belongs to another room', async () => {
      const theirs = await addItem(b, sourceB);
      expect(await page(theirs)).toEqual({ ids: ids.slice(0, 50), total: 120, next: ids[49], fromStart: true });

      await a.delete(searchItems).where(and(eq(searchItems.id, ids[49]), eq(searchItems.roomId, a.roomId)));
      expect(await page(ids[49])).toMatchObject({ ids: [...ids.slice(0, 49), ids[50]], total: 119, fromStart: true });
    });

    it('offers nothing to go on to at the end', async () => {
      expect(await page(ids[69])).toEqual({ ids: ids.slice(70), total: 120, next: null, fromStart: false });
      expect(await page(ids[119])).toEqual({ ids: [], total: 120, next: null, fromStart: false });
    });
  });

  it('keeps in its place an advert that has a larger id and an earlier time', async () => {
    const came = NOW - DAY_MS;
    const ids: number[] = [];
    for (let i = 0; i < REJECTED_PAGE + 10; i++) ids.unshift(await addItem(a, sourceA, { receivedAt: came + 10 * i }));
    // The last to be written, yet it came between the sixth and the seventh: its place is on the second page.
    const late = await addItem(a, sourceA, { receivedAt: came + 55 });
    const whole = [...ids.slice(0, -6), late, ...ids.slice(-6)];

    const first = await listRejected(a, {}, null, NOW);
    const second = await listRejected(a, {}, first.next, NOW);
    expect([...first.rows, ...second.rows].map((row) => row.itemId)).toEqual(whole);
  });

  it('keeps to the words and the request on every page', async () => {
    const wanted: number[] = [];
    for (let i = 0; i < REJECTED_PAGE + 1; i++) {
      wanted.unshift(await addItem(a, sourceA, { text: 'Cook', seenBy: [requestA] }));
      await addItem(a, sourceA, { text: 'Cook' });
      await addItem(a, sourceA, { text: 'Driver', seenBy: [requestA] });
    }

    const filter = { query: 'cook', requestId: requestA };
    const first = await listRejected(a, filter, null, NOW);
    expect(first).toMatchObject({ total: REJECTED_PAGE + 1, next: wanted[REJECTED_PAGE - 1] });
    const second = await listRejected(a, filter, first.next, NOW);
    expect(second).toMatchObject({ total: REJECTED_PAGE + 1, next: null });
    expect([...first.rows, ...second.rows].map((row) => row.itemId)).toEqual(wanted);
  });
});

describe('rateMatch', () => {
  it('stores the mark, who gave it and when, and keeps the finding for good', async () => {
    const { matchId } = await addFinding();

    await rateMatch(a, matchId, 'bad', '  too far  ', userA, LATER);

    expect(await matchRow(matchId)).toMatchObject({
      rating: 'bad',
      ratingReason: 'too far',
      ratedByUserId: userA,
      ratedAt: LATER,
      expiresAt: null,
    });
  });

  it('cuts a long reason and drops an empty one', async () => {
    const { matchId } = await addFinding();

    await rateMatch(a, matchId, 'good', 'word '.repeat(200), userA, NOW);
    const reason = (await matchRow(matchId)).ratingReason!;
    expect(reason.length).toBeLessThanOrEqual(RATING_REASON_MAX);
    expect(reason.endsWith('word')).toBe(true);

    await rateMatch(a, matchId, 'good', '   ', userA, NOW);
    expect((await matchRow(matchId)).ratingReason).toBeNull();
  });

  it('keeps the reason under the same mark given again without one, and drops it with the mark', async () => {
    const { matchId } = await addFinding();
    await rateMatch(a, matchId, 'good', 'close to work', userA, NOW);

    await rateMatch(a, matchId, 'good', null, userA, LATER);
    expect(await matchRow(matchId)).toMatchObject({ rating: 'good', ratingReason: 'close to work', ratedAt: LATER });

    await rateMatch(a, matchId, 'bad', null, userA, LATER);
    expect(await matchRow(matchId)).toMatchObject({ rating: 'bad', ratingReason: null });
  });

  it('gives an unrated finding its term back by the verdict', async () => {
    const cleared = { rating: 'none', ratingReason: null, ratedByUserId: null, ratedAt: null };
    for (const verdict of ['fits', 'maybe'] as const) {
      const { matchId } = await addFinding({ verdict, rating: 'good', ratingReason: 'x', ratedByUserId: userA, ratedAt: NOW });
      expect(await rateMatch(a, matchId, 'none', 'ignored', userA, LATER)).toEqual({ removed: false });
      expect(await matchRow(matchId)).toMatchObject({ ...cleared, expiresAt: LATER + FINDING_TTL_MS });
    }
    const { matchId } = await addFinding({ verdict: 'no', rating: 'good', expiresAt: null }, { expiresAt: NOW + 7 });
    await rateMatch(a, matchId, 'none', null, userA, LATER);
    expect(await matchRow(matchId)).toMatchObject({ ...cleared, expiresAt: NOW + 7 });
  });

  it('removes a pair made by hand and not reviewed yet when the person changes their mind', async () => {
    for (const rating of ['none', 'bad'] as const) {
      for (const state of ['waiting', 'taken', 'error'] as const) {
        const { matchId } = await addFinding({ reason: 'manual', state, verdict: null, rating: 'good' });
        expect(await rateMatch(a, matchId, rating, null, userA, NOW)).toEqual({ removed: true });
        expect(await matchRow(matchId)).toBeUndefined();
      }
    }
  });

  it('keeps a reviewed manual pair and an unreviewed pair of the screen', async () => {
    const manual = await addFinding({ reason: 'manual', rating: 'good' });
    const screen = await addFinding({ state: 'waiting', verdict: null, rating: 'good' });

    expect(await rateMatch(a, manual.matchId, 'bad', null, userA, NOW)).toEqual({ removed: false });
    await rateMatch(a, screen.matchId, 'bad', null, userA, NOW);

    expect((await matchRow(manual.matchId)).rating).toBe('bad');
    expect((await matchRow(screen.matchId)).rating).toBe('bad');
  });

  it('keeps an unreviewed manual pair that is still rated good', async () => {
    const { matchId } = await addFinding({ reason: 'manual', state: 'waiting', verdict: null, rating: 'good' });

    await rateMatch(a, matchId, 'good', 'close to work', userA, NOW);

    expect(await matchRow(matchId)).toMatchObject({ state: 'waiting', rating: 'good', ratingReason: 'close to work' });
  });

  it('leaves alone a pair of the screen that is being reviewed', async () => {
    const held = { reason: 'screen', state: 'taken', attempts: 1, claimToken: 'token', claimUntil: NOW + 5 } as const;
    for (const rating of ['good', 'bad', 'none'] as const) {
      const { matchId } = await addFinding({ ...held, verdict: null });
      await rateMatch(a, matchId, rating, null, userA, NOW);
      expect(await matchRow(matchId)).toMatchObject({ ...held, rating });
    }
  });

  it('gives an unreviewed pair of the screen the term of its advert when unrated', async () => {
    const { matchId } = await addFinding(
      { state: 'waiting', verdict: null, rating: 'good', expiresAt: null },
      { expiresAt: NOW + 7 },
    );

    await rateMatch(a, matchId, 'none', null, userA, LATER);

    expect(await matchRow(matchId)).toMatchObject({ rating: 'none', expiresAt: NOW + 7 });
  });

  it('leaves the hidden flag alone', async () => {
    const { matchId } = await addFinding({ hidden: true });

    for (const rating of ['good', 'none'] as const) {
      await rateMatch(a, matchId, rating, null, userA, NOW);
      expect((await matchRow(matchId)).hidden).toBe(true);
    }
  });

  it('refuses a pair that is not there', async () => {
    await expect(rateMatch(a, 999, 'good', null, userA, NOW)).rejects.toMatchObject({ key: 'search.errors.notFound' });
  });
});

describe('hideMatch', () => {
  it('changes the flag only', async () => {
    const { matchId } = await addFinding({ rating: 'good', ratedAt: NOW, expiresAt: null });
    const before = await matchRow(matchId);

    await hideMatch(a, matchId, true);
    expect(await matchRow(matchId)).toEqual({ ...before, hidden: true });
    await hideMatch(a, matchId, false);
    expect(await matchRow(matchId)).toEqual(before);
  });

  it('refuses a pair that is not there', async () => {
    await expect(hideMatch(a, 999, true)).rejects.toMatchObject({ key: 'search.errors.notFound' });
  });
});

describe('promoteItem', () => {
  it('queues a manual pair rated good, once however often it is asked', async () => {
    const itemId = await addItem(a, sourceA, { seenBy: [] });

    await promoteItem(a, itemId, requestA, userA, NOW);
    await promoteItem(a, itemId, requestA, userA, LATER);

    const rows = await pairRows(a, itemId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      requestId: requestA,
      reason: 'manual',
      state: 'waiting',
      verdict: null,
      rating: 'good',
      ratedByUserId: userA,
      ratedAt: LATER,
      createdAt: NOW,
      expiresAt: null,
    });
    const [item] = await a
      .select()
      .from(searchItems)
      .where(and(eq(searchItems.id, itemId), eq(searchItems.roomId, a.roomId)));
    expect(item.seenBy).toEqual([]);
    expect(await found({ show: 'good' })).toEqual([rows[0].id]);
    expect(await rejected()).toEqual([]);
  });

  it('rates a reviewed pair without reviewing it again, and brings it out of hiding', async () => {
    const { itemId, matchId } = await addFinding({ verdict: 'no', rating: 'bad', ratingReason: 'old', hidden: true });

    await promoteItem(a, itemId, requestA, userA, NOW);

    expect(await matchRow(matchId)).toMatchObject({
      reason: 'screen',
      state: 'done',
      verdict: 'no',
      rating: 'good',
      ratingReason: null,
      ratedByUserId: userA,
      ratedAt: NOW,
      expiresAt: null,
      hidden: false,
    });
  });

  it('keeps the reason a person has written meanwhile when asked again', async () => {
    const itemId = await addItem(a, sourceA);
    await promoteItem(a, itemId, requestA, userA, NOW);
    const [{ id }] = await pairRows(a, itemId);
    await rateMatch(a, id, 'good', 'has tools', userA, NOW);

    await promoteItem(a, itemId, requestA, userA, LATER);

    expect(await matchRow(id)).toMatchObject({ rating: 'good', ratingReason: 'has tools', ratedAt: LATER });
  });

  it('leaves a queued pair where it is', async () => {
    for (const state of ['waiting', 'taken'] as const) {
      const held = { state, reason: 'screen' as const, verdict: null, attempts: 2, claimToken: 'token', claimUntil: NOW + 5 };
      const { itemId, matchId } = await addFinding(held);
      await promoteItem(a, itemId, requestA, userA, NOW);
      expect(await matchRow(matchId)).toMatchObject({ ...held, rating: 'good', expiresAt: null });
    }
  });

  it('puts a failed pair back in the queue', async () => {
    const { itemId, matchId } = await addFinding({
      state: 'error',
      verdict: null,
      attempts: 3,
      claimToken: 'token',
      claimUntil: NOW,
    });

    await promoteItem(a, itemId, requestA, userA, NOW);

    expect(await matchRow(matchId)).toMatchObject({
      reason: 'manual',
      state: 'waiting',
      attempts: 0,
      claimToken: null,
      claimUntil: null,
      rating: 'good',
    });
  });

  it('returns to the rejected ones a failed pair taken and then turned down', async () => {
    const { itemId, matchId } = await addFinding({ state: 'error', verdict: null });

    await promoteItem(a, itemId, requestA, userA, NOW);
    await rateMatch(a, matchId, 'bad', null, userA, NOW);

    expect(await matchRow(matchId)).toBeUndefined();
    expect(await rejected()).toEqual([itemId]);
  });

  it('takes a paused request and refuses an archived one', async () => {
    const paused = await addRequest(a, 'Paused', { state: 'paused' });
    const archived = await addRequest(a, 'Archived', { state: 'archived' });
    const itemId = await addItem(a, sourceA);

    await promoteItem(a, itemId, paused, userA, NOW);
    await expect(promoteItem(a, itemId, archived, userA, NOW)).rejects.toMatchObject({ key: 'search.errors.archived' });
    expect((await pairRows(a, itemId)).map((row) => row.requestId)).toEqual([paused]);
  });

  it('takes only a first advert, and only what is there', async () => {
    const first = await addItem(a, sourceA);
    const repeat = await addItem(a, sourceA, { sameAsId: first, text: null });
    const notFound = { key: 'search.errors.notFound' };

    await expect(promoteItem(a, repeat, requestA, userA, NOW)).rejects.toMatchObject(notFound);
    await expect(promoteItem(a, 999, requestA, userA, NOW)).rejects.toMatchObject(notFound);
    await expect(promoteItem(a, first, 999, userA, NOW)).rejects.toMatchObject(notFound);
  });
});

describe('an advert a person takes and the review turns down', () => {
  const term = NOW + 3 * DAY_MS;
  let itemId: number;
  let matchId: number;

  beforeEach(async () => {
    itemId = await addItem(a, sourceA, { seenBy: [requestA], expiresAt: term });
    await promoteItem(a, itemId, requestA, userA, NOW);
    [{ id: matchId }] = await pairRows(a, itemId);
    // as the review leaves a pair that has been rated
    await a
      .update(searchMatches)
      .set({ state: 'done', verdict: 'no', reviewedAt: NOW })
      .where(and(eq(searchMatches.id, matchId), eq(searchMatches.roomId, a.roomId)));
  });

  it('is found among the bad ones when the person agrees', async () => {
    await rateMatch(a, matchId, 'bad', null, userA, LATER);

    expect(await found({ show: 'bad' })).toEqual([matchId]);
    expect(await found({ show: 'good' })).toEqual([]);
    expect(await rejected()).toEqual([]);
    expect(await rejected({ requestId: requestA })).toEqual([]);
    // The two screens that count the bad ones agree, and what teaches the program is in sight.
    expect(await findingCounts(a, NOW)).toEqual(new Map([[requestA, { new: 0, good: 0, bad: 1, hidden: 0 }]]));
    expect((await searchStats(a, NOW)).requests).toMatchObject([{ id: requestA, good: 0, bad: 1 }]);
    expect(await getExamples(a, requestA)).toMatchObject([{ good: false }]);
  });

  it('is rejected again, and kept no longer than the rest of them, when the mark is withdrawn', async () => {
    await rateMatch(a, matchId, 'bad', null, userA, LATER);
    await rateMatch(a, matchId, 'none', null, userA, LATER);

    for (const show of ['new', 'good', 'bad', 'hidden'] as const) expect(await found({ show })).toEqual([]);
    expect(await findingCounts(a, NOW)).toEqual(new Map());
    expect(await getExamples(a, requestA)).toEqual([]);
    expect(await rejected()).toEqual([itemId]);

    expect((await matchRow(matchId)).expiresAt).toBe(term);
    await cleanupSearch(base, term);
    expect(await matchRow(matchId)).toBeUndefined();
    expect(await a.select().from(searchItems).where(eq(searchItems.roomId, a.roomId))).toEqual([]);
  });
});

describe('two rooms', () => {
  let itemA: number;
  let matchA: number;
  let rejectedA: number;

  beforeEach(async () => {
    ({ itemId: itemA, matchId: matchA } = await addFinding());
    rejectedA = await addItem(a, sourceA, { seenBy: [requestA, requestB] });
  });

  it('do not see each other in the lists and the counts', async () => {
    const own = await addItem(b, sourceB);
    const match = await addMatch(b, requestB, own);

    expect(await found()).toEqual([matchA]);
    expect(await found({}, b)).toEqual([match]);
    expect(await found({ requestId: requestA }, b)).toEqual([]);
    expect([...(await findingCounts(b, NOW)).keys()]).toEqual([requestB]);
    expect(await rejected()).toEqual([rejectedA]);
    expect(await rejected({}, b)).toEqual([]);
    expect((await listRejected(b, {}, null, NOW)).total).toBe(0);
    expect(await rejected({ requestId: requestA }, b)).toEqual([]);
    expect(await rejected({ requestId: requestB }, b)).toEqual([]);
  });

  it('do not touch each other through the actions', async () => {
    const notFound = { key: 'search.errors.notFound' };
    const before = await matchRow(matchA);
    const ownItem = await addItem(b, sourceB);

    await expect(rateMatch(b, matchA, 'bad', null, userB, NOW)).rejects.toMatchObject(notFound);
    await expect(rateMatch(b, matchA, 'none', null, userB, NOW)).rejects.toMatchObject(notFound);
    await expect(hideMatch(b, matchA, true)).rejects.toMatchObject(notFound);
    await expect(promoteItem(b, itemA, requestB, userB, NOW)).rejects.toMatchObject(notFound);
    await expect(promoteItem(b, ownItem, requestA, userB, NOW)).rejects.toMatchObject(notFound);

    expect(await matchRow(matchA)).toEqual(before);
    expect(await pairRows(a, itemA)).toHaveLength(1);
    expect(await pairRows(b, ownItem)).toEqual([]);
  });
});

describe('hasAdverts', () => {
  it('says whether the room has got any advert, not counting another room', async () => {
    await addItem(b, sourceB);
    expect(await hasAdverts(a)).toBe(false);
    await addItem(a, sourceA);
    expect(await hasAdverts(a)).toBe(true);
  });
});
