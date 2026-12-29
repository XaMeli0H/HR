import { and, asc, eq, type SQL } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import {
  searchDailyRequests,
  searchItems,
  searchMatches,
  searchRequests,
  searchSources,
  searchUsage,
  users,
} from '@/db/schema';
import { addTestRoom, createTestDb } from '@/test/db';
import { createFakeAi, type FakeAi, type FakeStep } from './ai/fake';
import type { AiCall } from './ai/types';
import { CLAIM_MS, DAY_MS, FINDING_TTL_MS, MICRO_PER_USD } from './const';
import { hideMatch, listNewFindings, listRejected, rateMatch } from './findings';
import type { ReviewAnswer } from './prompts';
import { claimMatches, type MatchesClaim } from './queue';
import { createRequest, setRequestState, updateRequest, type RequestWithConditions } from './requests';
import type { RequestInput } from './requestSchema';
import { reviewNext } from './review';
import { setSearchSettings } from './settings';
import type { PortionStop } from './step';

const NOW = Date.UTC(2026, 11, 28, 12);
/** A row nobody holds. */
const FREE = { claimToken: null, claimUntil: null };

type Said = ReviewAnswer['adverts'][number];
/** What the model says of an advert; its answers go by the texts of the conditions, each with a quote. */
type Opinion = Partial<Omit<Said, 'n' | 'answers'>> & {
  answers: Record<string, [Said['answers'][number]['answer'], string | null]>;
};

/** The conditions of the request. */
const ROOMS = 'Two rooms';
const FEE = 'Agency fee';
/** An advert for each verdict. */
const FITS = 'Two rooms in the centre, 500 euro, call 069123456';
const MAYBE = 'Flat by the park';
const NO = 'Two rooms, agency fee 50%';
const OPINIONS: Record<string, Opinion> = {
  [FITS]: {
    answers: { [ROOMS]: ['yes', 'Two rooms'], [FEE]: ['unknown', null] },
    explanation: 'A flat in the centre.',
    facts: [{ key: 'price', value: '500 euro' }],
    contacts: [{ type: 'phone', value: '069123456' }],
  },
  [MAYBE]: {
    answers: { [ROOMS]: ['unknown', null], [FEE]: ['unknown', null] },
    explanation: 'A flat by the park.',
    toClarify: 'How many rooms are there?',
  },
  [NO]: {
    answers: { [ROOMS]: ['yes', 'Two rooms'], [FEE]: ['yes', 'agency fee'] },
    explanation: 'A flat with a fee.',
  },
};

let db: Db;
let sourceId: number;
let request: RequestWithConditions;
let now: number;
const clock = () => now;

beforeEach(async () => {
  now = NOW;
  db = await createTestDb();
  await setSearchSettings(db, { enabled: true, monthlyLimitUsd: 100 });
  sourceId = await addSource();
  request = await createRequest(db, input([condition('must', ROOMS), condition('exclude', FEE)]), null, NOW);
});

type Condition = RequestInput['conditions'][number];
const condition = (kind: Condition['kind'], text: string, state: Condition['state'] = 'active'): Condition => ({
  kind,
  text,
  origin: 'user',
  state,
});

const input = (conditions: Condition[]): RequestInput => ({
  kind: 'other',
  title: 'Flat',
  text: 'Flat',
  brief: { looking: 'flat', author: '', geography: '', languages: '', extract: ['price'] },
  language: 'en',
  vacancyId: null,
  conditions,
});

const removeRequest = () =>
  db.delete(searchRequests).where(and(eq(searchRequests.roomId, db.roomId), eq(searchRequests.id, request.id)));

let next = 0;

async function addSource(title = 'Chat', room = db): Promise<number> {
  next += 1;
  const [row] = await room
    .insert(searchSources)
    .values({ roomId: room.roomId, kind: 'manual', externalId: `s${next}`, title })
    .returning();
  return row.id;
}

/** An advert and its pair with the request, waiting to be reviewed. */
async function addPair(
  text: string,
  set: Partial<typeof searchMatches.$inferInsert> = {},
  advert: Partial<typeof searchItems.$inferInsert> = {},
  room = db,
): Promise<number> {
  next += 1;
  const { roomId } = room;
  const [item] = await room
    .insert(searchItems)
    .values({
      roomId,
      sourceId,
      externalId: `x${next}`,
      text,
      receivedAt: NOW,
      textHash: 'hash',
      expiresAt: NOW + 3 * DAY_MS,
      ...advert,
    })
    .returning();
  const [pair] = await room
    .insert(searchMatches)
    .values({
      roomId,
      requestId: request.id,
      itemId: item.id,
      reason: 'screen',
      createdAt: NOW,
      expiresAt: NOW + DAY_MS,
      ...set,
    })
    .returning();
  return pair.id;
}

async function addUser(): Promise<number> {
  const [row] = await db
    .insert(users)
    .values({ login: 'ann', name: 'Ann', passwordHash: 'x', roomId: db.roomId })
    .returning();
  return row.id;
}

/** What a call showed. */
function shown(call: AiCall<unknown>) {
  const { request: asked } = JSON.parse(call.system[1]) as {
    request: { conditions: { c: number; kind: string; text: string }[] };
  };
  const { examples } = JSON.parse(call.context ?? '{}') as {
    examples?: { text: string; rated: string; reason?: string }[];
  };
  const adverts = JSON.parse(call.user) as { n: number; source: string; text: string }[];
  return { conditions: asked.conditions, examples, adverts };
}

/**
 * A model that goes by a list: for the text of an advert, what it says of it. An advert
 * missing from the list gets no answer. `meanwhile` happens while the call runs.
 */
function reviewer(opinions: Record<string, Opinion>, meanwhile: () => unknown = () => {}): FakeAi {
  return createFakeAi(async (call) => {
    await meanwhile();
    const { conditions, adverts } = shown(call);
    const said = adverts.flatMap(({ n, text }): Said[] => {
      if (!(text in opinions)) return [];
      const { answers, ...rest } = opinions[text];
      return [
        {
          n,
          sought: 'yes',
          answers: Object.entries(answers).map(([about, [answer, quote]]) => ({
            c: conditions.findIndex((asked) => asked.text === about) + 1,
            quote,
            answer,
          })),
          explanation: '',
          toClarify: null,
          facts: [],
          contacts: [],
          likeness: 'neither',
          ...rest,
        },
      ];
    });
    return { data: { adverts: said } };
  });
}

async function match(id: number, room = db) {
  const [row] = await room
    .select()
    .from(searchMatches)
    .where(and(eq(searchMatches.roomId, room.roomId), eq(searchMatches.id, id)));
  return row;
}

const removePair = (id: number) =>
  db.delete(searchMatches).where(and(eq(searchMatches.roomId, db.roomId), eq(searchMatches.id, id)));

/** The pair goes with it. */
async function removeAdvertOf(id: number): Promise<void> {
  const { itemId } = await match(id);
  await db.delete(searchItems).where(and(eq(searchItems.roomId, db.roomId), eq(searchItems.id, itemId)));
}

const counted = (room = db) =>
  room
    .select()
    .from(searchDailyRequests)
    .where(eq(searchDailyRequests.roomId, room.roomId))
    .orderBy(asc(searchDailyRequests.day), asc(searchDailyRequests.sourceId));

const spending = () => db.select().from(searchUsage).where(eq(searchUsage.roomId, db.roomId));

/** The same database, with something else in place of one of its methods. */
const withMethod = (method: object) => Object.assign(Object.create(db) as Db, method);

describe('reviewNext: an ordinary call', () => {
  it('returns null when no pair is waiting', async () => {
    await addPair(FITS, { state: 'done' });
    const ai = reviewer(OPINIONS);

    expect(await reviewNext(db, ai, clock)).toBeNull();
    expect(ai.calls).toHaveLength(0);
  });

  it('saves a verdict on each advert, with everything said about it', async () => {
    now = Date.UTC(2026, 11, 28, 23, 59);
    const asked = now;
    const other = await addSource();
    const fits = await addPair(FITS);
    const maybe = await addPair(MAYBE);
    const no = await addPair(NO, {}, { sourceId: other, expiresAt: NOW + 5 * DAY_MS });
    const ai = reviewer(OPINIONS, () => (now += 2 * 60_000));

    expect(await reviewNext(db, ai, clock)).toEqual({ worked: 3, stop: null, unread: false });

    const [rooms, fee] = request.conditions.map(({ id, kind, text }) => ({ conditionId: id, kind, text }));
    const reviewed = {
      state: 'done',
      attempts: 0,
      ...FREE,
      requestVersion: request.version,
      reviewedAt: now,
      reason: 'screen',
      rating: 'none',
      hidden: false,
    };
    expect(await match(fits)).toMatchObject({
      ...reviewed,
      verdict: 'fits',
      score: 85,
      explanation: 'A flat in the centre.',
      toClarify: null,
      answers: [
        { ...rooms, answer: 'yes', quote: 'Two rooms' },
        { ...fee, answer: 'unknown', quote: null },
      ],
      facts: [{ key: 'price', value: '500 euro' }],
      contacts: [{ type: 'phone', value: '069123456' }],
      expiresAt: now + FINDING_TTL_MS,
    });
    expect(await match(maybe)).toMatchObject({
      ...reviewed,
      verdict: 'maybe',
      score: 15,
      explanation: 'A flat by the park.',
      toClarify: 'How many rooms are there?',
      answers: [
        { ...rooms, answer: 'unknown', quote: null },
        { ...fee, answer: 'unknown', quote: null },
      ],
      facts: [],
      contacts: [],
      expiresAt: now + FINDING_TTL_MS,
    });
    expect(await match(no)).toMatchObject({
      ...reviewed,
      verdict: 'no',
      explanation: 'A flat with a fee.',
      answers: [
        { ...rooms, answer: 'yes', quote: 'Two rooms' },
        { ...fee, answer: 'yes', quote: 'agency fee' },
      ],
      // A rejected one goes together with its advert.
      expiresAt: NOW + 5 * DAY_MS,
    });

    const day = { day: '2026-12-29', requestId: request.id };
    expect(await counted()).toMatchObject([
      { ...day, sourceId, reviewed: 2, fits: 1, maybe: 1, no: 0 },
      { ...day, sourceId: other, reviewed: 1, fits: 0, maybe: 0, no: 1 },
    ]);
    expect(ai.calls).toHaveLength(1);
    expect(await spending()).toMatchObject([
      { step: 'review', requestId: request.id, state: 'done', createdAt: asked },
    ]);
  });

  it('shows the adverts with their sources, and what people said of earlier ones', async () => {
    const rated = { state: 'done', verdict: 'fits', rating: 'bad', ratingReason: 'Too dear', ratedAt: NOW } as const;
    await addPair('Two rooms, 900 euro', { ...rated, expiresAt: null });
    await addPair(FITS);
    const ai = reviewer(OPINIONS);

    await reviewNext(db, ai, clock);

    expect(shown(ai.calls[0])).toMatchObject({
      examples: [{ text: 'Two rooms, 900 euro', rated: 'bad', reason: 'Too dear' }],
      adverts: [{ n: 1, source: 'Chat', text: FITS }],
    });
  });

  it('forgets the failed tries once there is an answer', async () => {
    const id = await addPair(FITS, { attempts: 2 });

    await reviewNext(db, reviewer(OPINIONS), clock);

    expect(await match(id)).toMatchObject({ state: 'done', attempts: 0 });
  });

  it('reviews an advert taken by hand and leaves it to the person who took it', async () => {
    const id = await addPair(NO, { reason: 'manual', rating: 'good', ratedAt: NOW, expiresAt: null });

    await reviewNext(db, reviewer(OPINIONS), clock);

    expect(await match(id)).toMatchObject({
      state: 'done',
      verdict: 'no',
      reason: 'manual',
      rating: 'good',
      ratedAt: NOW,
      expiresAt: null,
    });
  });
});

describe('reviewNext: how the answers are taken', () => {
  it('neither asks about a condition that is switched off nor counts it', async () => {
    const conditions = [condition('must', ROOMS), condition('must', 'Pets allowed', 'off'), condition('exclude', FEE)];
    request = await createRequest(db, input(conditions), null, NOW);
    const id = await addPair(FITS);
    const ai = reviewer(OPINIONS);

    await reviewNext(db, ai, clock);

    expect(shown(ai.calls[0]).conditions).toEqual([
      { c: 1, kind: 'must', text: ROOMS },
      { c: 2, kind: 'exclude', text: FEE },
    ]);
    expect(await match(id)).toMatchObject({
      verdict: 'fits',
      score: 85,
      answers: [
        { conditionId: request.conditions[0].id, answer: 'yes' },
        { conditionId: request.conditions[2].id, answer: 'unknown' },
      ],
    });
  });

  it('does not take a yes whose words are not in the advert', async () => {
    const id = await addPair(MAYBE);
    const ai = reviewer({ [MAYBE]: { answers: { [ROOMS]: ['yes', 'two spacious rooms'] } } });

    await reviewNext(db, ai, clock);

    expect(await match(id)).toMatchObject({
      verdict: 'maybe',
      answers: [
        { text: ROOMS, answer: 'unknown', quote: null },
        { text: FEE, answer: 'unknown', quote: null },
      ],
    });
  });

  it('takes the words from the name of the source as well', async () => {
    const id = await addPair(MAYBE, {}, { sourceId: await addSource('Two-room flats in Riga') });
    const ai = reviewer({ [MAYBE]: { answers: { [ROOMS]: ['yes', 'Two-room flats'] } } });

    await reviewNext(db, ai, clock);

    expect(await match(id)).toMatchObject({ verdict: 'fits', answers: [{ quote: 'Two-room flats' }, { quote: null }] });
  });

  it('keeps only the contacts that stand in the advert itself', async () => {
    const id = await addPair(FITS, {}, { sourceId: await addSource('Chat @riga_flats') });
    const ai = reviewer({
      [FITS]: {
        ...OPINIONS[FITS],
        contacts: [
          { type: 'phone', value: '068000111' },
          { type: 'telegram', value: '@riga_flats' },
          { type: 'phone', value: '069123456' },
        ],
      },
    });

    await reviewNext(db, ai, clock);

    expect(await match(id)).toMatchObject({ contacts: [{ type: 'phone', value: '069123456' }] });
  });

  it('turns down what is not sought though every condition is met, and asks about what may be', async () => {
    const [free, city] = ['бесплатно', 'Берлин'];
    request = await createRequest(db, { ...input([condition('must', free), condition('must', city)]), title: 'Диван' }, null, NOW);
    const wardrobe = 'Отдам шкаф бесплатно, Берлин';
    const unsure = 'Отдам бесплатно, Берлин, фото в личку';
    const answers: Opinion['answers'] = { [free]: ['yes', free], [city]: ['yes', city] };
    const no = await addPair(wardrobe, {}, { screenState: 'done' });
    const maybe = await addPair(unsure, {}, { screenState: 'done' });
    const ai = reviewer({
      [wardrobe]: { sought: 'no', answers, explanation: 'Шкаф, а не диван.' },
      [unsure]: { sought: 'unknown', answers, explanation: 'Не сказано, что отдают.' },
    });

    await reviewNext(db, ai, clock);

    expect(await match(no)).toMatchObject({ verdict: 'no', explanation: 'Шкаф, а не диван.' });
    expect(await match(maybe)).toMatchObject({ verdict: 'maybe' });
    const rejected = await listRejected(db, {}, null, now);
    expect(rejected.rows).toMatchObject([{ text: wardrobe, reviews: [{ matchId: no, explanation: 'Шкаф, а не диван.' }] }]);
    const fresh = await listNewFindings(db, {}, null, now);
    expect(fresh.rows).toMatchObject([{ text: unsure, verdict: 'maybe' }]);
  });

  it.each([
    { likeness: 'accepted', fits: 100, maybe: 30 },
    { likeness: 'rejected', fits: 55, maybe: 0 },
    { likeness: 'neither', fits: 85, maybe: 15 },
  ] as const)('moves an advert that is $likeness by likeness in the list and keeps the verdict', async (expected) => {
    const { likeness } = expected;
    const fits = await addPair(FITS);
    const maybe = await addPair(MAYBE);
    const ai = reviewer({ [FITS]: { ...OPINIONS[FITS], likeness }, [MAYBE]: { ...OPINIONS[MAYBE], likeness } });

    await reviewNext(db, ai, clock);

    expect(await match(fits)).toMatchObject({ verdict: 'fits', score: expected.fits });
    expect(await match(maybe)).toMatchObject({ verdict: 'maybe', score: expected.maybe });
  });

  it.each([
    { likeness: 'accepted', score: 115 },
    { likeness: 'neither', score: 100 },
    { likeness: 'rejected', score: 70 },
  ] as const)('moves an advert that meets everything by its likeness, with no upper limit: $likeness', async ({ likeness, score }) => {
    const park = 'By the park';
    request = await createRequest(db, input([condition('must', ROOMS), condition('plus', park)]), null, NOW);
    const advert = 'Two rooms by the park';
    const id = await addPair(advert);
    const ai = reviewer({
      [advert]: { answers: { [ROOMS]: ['yes', 'Two rooms'], [park]: ['yes', 'by the park'] }, likeness },
    });

    await reviewNext(db, ai, clock);

    expect(await match(id)).toMatchObject({ verdict: 'fits', score });
  });
});

describe('reviewNext: what happens during the call', () => {
  it.each([
    { rating: 'bad', advert: FITS, verdict: 'fits' },
    { rating: 'good', advert: NO, verdict: 'no' },
  ] as const)('keeps the rating "$rating" given meanwhile, and the finding for good', async ({ rating, advert, verdict }) => {
    const user = await addUser();
    const id = await addPair(advert);
    const ai = reviewer(OPINIONS, async () => {
      now += 60_000;
      await rateMatch(db, id, rating, 'Seen it before', user, now);
      await hideMatch(db, id, true);
      now += 60_000;
    });

    expect(await reviewNext(db, ai, clock)).toEqual({ worked: 1, stop: null, unread: false });

    expect(await match(id)).toMatchObject({
      state: 'done',
      verdict,
      reviewedAt: NOW + 120_000,
      rating,
      ratingReason: 'Seen it before',
      ratedByUserId: user,
      ratedAt: NOW + 60_000,
      hidden: true,
      expiresAt: null,
    });
  });

  it('saves the answer under the conditions it was given for', async () => {
    const id = await addPair(FITS);
    const changed = input([condition('must', 'Three rooms')]);
    const ai = reviewer(OPINIONS, () => updateRequest(db, request.id, changed, request.updatedAt, now));

    expect(await reviewNext(db, ai, clock)).toEqual({ worked: 1, stop: null, unread: false });

    expect(await match(id)).toMatchObject({
      requestVersion: request.version,
      verdict: 'fits',
      answers: [{ text: ROOMS }, { text: FEE }],
    });
    expect((await listNewFindings(db, {}, null, now)).rows).toMatchObject([{ id, outdated: true }]);
  });

  it.each(['paused', 'archived'] as const)('saves the answer for a request %s meanwhile', async (state) => {
    const id = await addPair(FITS);
    const ai = reviewer(OPINIONS, () => setRequestState(db, request.id, state));

    expect(await reviewNext(db, ai, clock)).toEqual({ worked: 1, stop: null, unread: false });

    expect(await match(id)).toMatchObject({ state: 'done', verdict: 'fits', ...FREE });
  });

  it('lets the answer go when the request is deleted meanwhile, and still counts the money', async () => {
    // The second one gets no answer: nor is there anything left to count a failed try for.
    const ids = [await addPair(FITS), await addPair('Garage')];
    const ai = reviewer(OPINIONS, removeRequest);

    expect(await reviewNext(db, ai, clock)).toEqual({ worked: 0, stop: null, unread: false });

    for (const id of ids) expect(await match(id)).toBeUndefined();
    expect(await counted()).toEqual([]);
    expect(await spending()).toMatchObject([{ requestId: null, state: 'done' }]);
  });

  it.each([
    { what: 'pair', remove: removePair },
    { what: 'advert', remove: removeAdvertOf },
  ])('saves the others when one $what is deleted meanwhile', async ({ remove }) => {
    const gone = await addPair(NO);
    const left = await addPair(FITS);

    expect(await reviewNext(db, reviewer(OPINIONS, () => remove(gone)), clock)).toEqual({ worked: 1, stop: null, unread: false });

    expect(await match(gone)).toBeUndefined();
    expect(await match(left)).toMatchObject({ state: 'done', verdict: 'fits' });
    expect(await counted()).toMatchObject([{ sourceId, reviewed: 1, fits: 1, maybe: 0, no: 0 }]);
  });

  it('saves an answer that came after the claim ran out when nobody else has taken the pairs', async () => {
    const id = await addPair(FITS);
    const ai = reviewer(OPINIONS, () => (now += CLAIM_MS));

    expect(await reviewNext(db, ai, clock)).toEqual({ worked: 1, stop: null, unread: false });

    expect(await match(id)).toMatchObject({ state: 'done', verdict: 'fits', attempts: 0, reviewedAt: NOW + CLAIM_MS, ...FREE });
    expect(await counted()).toMatchObject([{ sourceId, reviewed: 1, fits: 1, maybe: 0, no: 0 }]);
  });

  it('writes nothing when the claim ran out and somebody else took the pairs', async () => {
    // The second one gets no answer: its failed try is not ours to count either.
    const ids = [await addPair(FITS), await addPair('Garage')];
    const taken: (MatchesClaim | null)[] = [];
    const ai = reviewer(OPINIONS, async () => {
      now += CLAIM_MS;
      taken.push(await claimMatches(db, now));
    });

    expect(await reviewNext(db, ai, clock)).toEqual({ worked: 0, stop: null, unread: false });

    const theirs = { claimToken: taken[0]?.token, claimUntil: now + CLAIM_MS };
    expect(taken[0]?.matches).toHaveLength(2);
    for (const id of ids) {
      expect(await match(id)).toMatchObject({ state: 'taken', attempts: 1, verdict: null, reviewedAt: null, ...theirs });
    }
    expect(await counted()).toEqual([]);
  });
});

describe('reviewNext: a request that is gone before the call', () => {
  it('asks nothing when it is deleted right after the pairs are taken', async () => {
    await addPair(FITS);
    const transaction: Db['transaction'] = (...args) => db.transaction(...args).finally(removeRequest);
    const ai = reviewer(OPINIONS);

    expect(await reviewNext(withMethod({ transaction }), ai, clock)).toEqual({ worked: 0, stop: null, unread: false });

    expect(ai.calls).toHaveLength(0);
    expect(await spending()).toEqual([]);
  });

  it('asks nothing when it is deleted right before the money is set aside', async () => {
    await addPair(FITS);
    const all = async (query: SQL) => {
      await removeRequest();
      return db.all(query);
    };
    const ai = reviewer(OPINIONS);

    expect(await reviewNext(withMethod({ all }), ai, clock)).toEqual({ worked: 0, stop: null, unread: false });

    expect(ai.calls).toHaveLength(0);
    expect(await spending()).toEqual([]);
  });

  it('does not hide any other trouble with the database', async () => {
    await addPair(FITS);
    const all = () => Promise.reject(new Error('disk is full'));
    const ai = reviewer(OPINIONS);

    await expect(reviewNext(withMethod({ all }), ai, clock)).rejects.toThrow('disk is full');

    expect(ai.calls).toHaveLength(0);
  });
});

describe('reviewNext: an answer that is not there', () => {
  it('counts a failed try for the adverts left without an answer', async () => {
    const answered = await addPair(FITS);
    const skipped = await addPair('Garage');
    // Said something, but answered not one condition.
    const evaded = await addPair(MAYBE);
    const ai = reviewer({ [FITS]: OPINIONS[FITS], [MAYBE]: { answers: {}, explanation: 'Hard to say.' } });

    expect(await reviewNext(db, ai, clock)).toEqual({ worked: 1, stop: null, unread: false });

    expect(await match(answered)).toMatchObject({ state: 'done', verdict: 'fits', attempts: 0, ...FREE });
    for (const id of [skipped, evaded]) {
      expect(await match(id)).toMatchObject({ state: 'waiting', verdict: null, explanation: null, attempts: 1, ...FREE });
    }
    expect(await counted()).toMatchObject([{ reviewed: 1, fits: 1, maybe: 0, no: 0 }]);
  });

  it.each<{ what: string; step: FakeStep; stop: PortionStop | null; attempts: number; unread?: true }>([
    { what: 'the key is turned down', step: { fail: 'auth' }, stop: 'auth', attempts: 0 },
    { what: 'the service is busy', step: { fail: 'rateLimited' }, stop: 'busy', attempts: 0 },
    { what: 'the connection broke halfway', step: { fail: 'network', spent: 'unknown' }, stop: 'busy', attempts: 1 },
    { what: 'the call threw', step: { throw: new Error('boom') }, stop: 'failed', attempts: 1 },
    { what: 'the model refused', step: { fail: 'refusal' }, stop: null, attempts: 1, unread: true },
    { what: 'the answer names no adverts', step: { data: { adverts: [] } }, stop: null, attempts: 1, unread: true },
  ])('gives the pairs back when $what', async ({ step, stop, attempts, unread = false }) => {
    const id = await addPair(FITS);
    const ai = createFakeAi([step]);

    expect(await reviewNext(db, ai, clock)).toEqual({ worked: 0, stop, unread });

    expect(ai.calls).toHaveLength(1);
    expect(await match(id)).toMatchObject({ state: 'waiting', verdict: null, attempts, expiresAt: NOW + DAY_MS, ...FREE });
    expect(await counted()).toEqual([]);
  });

  it('asks nothing when the money of the month is spent', async () => {
    await setSearchSettings(db, { enabled: true, monthlyLimitUsd: 1 });
    const spent = { month: '2026-12', day: '2026-12-28', step: 'screen', state: 'done', costMicroUsd: MICRO_PER_USD } as const;
    await db.insert(searchUsage).values({ ...spent, roomId: db.roomId, model: 'any' });
    const id = await addPair(FITS);
    const ai = reviewer(OPINIONS);

    expect(await reviewNext(db, ai, clock)).toEqual({ worked: 0, stop: 'limit', unread: false });

    expect(ai.calls).toHaveLength(0);
    expect(await match(id)).toMatchObject({ state: 'waiting', attempts: 0, ...FREE });
  });
});

it('reviewNext keeps to its own firm', async () => {
  const other = await addTestRoom(db, 'Other');
  const { id: requestId } = await createRequest(other, input([condition('must', ROOMS)]), null, NOW);
  const theirs = await addPair(FITS, { requestId }, { sourceId: await addSource('Chat', other) }, other);
  const ours = await addPair(MAYBE);
  const ai = reviewer(OPINIONS);

  expect(await reviewNext(db, ai, clock)).toEqual({ worked: 1, stop: null, unread: false });
  expect(await reviewNext(db, ai, clock)).toBeNull();

  expect(ai.calls.map((call) => shown(call).adverts.map(({ text }) => text))).toEqual([[MAYBE]]);
  expect(await match(ours)).toMatchObject({ state: 'done' });
  expect(await match(theirs, other)).toMatchObject({ state: 'waiting', verdict: null, attempts: 0, ...FREE });
  expect(await counted(other)).toEqual([]);
});
