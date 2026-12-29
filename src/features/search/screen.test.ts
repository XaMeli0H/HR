import { and, asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { searchDailySources, searchItems, searchMatches, searchRequests, searchSources, searchUsage } from '@/db/schema';
import { addTestRoom, createTestDb } from '@/test/db';
import { createFakeAi, type FakeAi, type FakeStep } from './ai/fake';
import type { AiCall } from './ai/types';
import { CLAIM_MS, DAY_MS, MICRO_PER_USD, SCREEN_BATCH } from './const';
import { SCREEN_REQUESTS } from './prompts';
import { claimItems, type ItemsClaim } from './queue';
import { startRecheck } from './recheck';
import { createRequest, setRequestState } from './requests';
import { screenNext } from './screen';
import { setSearchSettings } from './settings';
import type { PortionStop } from './step';
import type { SearchRequestState } from './types';

const NOW = Date.UTC(2026, 11, 28, 12);
/** A row nobody holds. */
const FREE = { claimToken: null, claimUntil: null };

let db: Db;
let sourceId: number;
let now: number;
const clock = () => now;

beforeEach(async () => {
  now = NOW;
  db = await createTestDb();
  await setSearchSettings(db, { enabled: true, monthlyLimitUsd: 100 });
  sourceId = await addSource();
});

let next = 0;

async function addSource(room = db): Promise<number> {
  next += 1;
  const [row] = await room
    .insert(searchSources)
    .values({ roomId: room.roomId, kind: 'manual', externalId: `s${next}`, title: 'Chat' })
    .returning();
  return row.id;
}

async function addItem(text: string, set: Partial<typeof searchItems.$inferInsert> = {}, room = db): Promise<number> {
  next += 1;
  const [row] = await room
    .insert(searchItems)
    .values({
      roomId: room.roomId,
      sourceId,
      externalId: `x${next}`,
      text,
      receivedAt: NOW,
      textHash: 'hash',
      expiresAt: NOW + DAY_MS,
      ...set,
    })
    .returning();
  return row.id;
}

/** A request is told from the others by what it looks for. */
async function addRequest(looking: string, state: SearchRequestState = 'active', room = db): Promise<number> {
  const { id } = await createRequest(
    room,
    {
      kind: 'other',
      title: looking,
      text: looking,
      brief: { looking, author: '', geography: '', languages: '', extract: [] },
      language: 'en',
      vacancyId: null,
      conditions: [{ kind: 'must', text: `Offered: ${looking}`, origin: 'user', state: 'active' }],
    },
    null,
    NOW,
  );
  await setRequestState(room, id, state);
  return id;
}

const removeRequest = (id: number) =>
  db.delete(searchRequests).where(and(eq(searchRequests.roomId, db.roomId), eq(searchRequests.id, id)));

/** What a call showed: what its requests look for, and the texts of its adverts. */
function shown(call: AiCall<unknown>): { requests: string[]; adverts: string[] } {
  const requests = JSON.parse(call.system[1]) as { looking: string }[];
  const adverts = JSON.parse(call.user) as { text: string }[];
  return { requests: requests.map(({ looking }) => looking), adverts: adverts.map(({ text }) => text) };
}

/**
 * A model that goes by a list: for the text of an advert, what the requests it suits look for.
 * An advert missing from the list gets no answer. `meanwhile` happens while the call runs.
 */
function sorter(suits: Record<string, string[]>, meanwhile: () => unknown = () => {}): FakeAi {
  return createFakeAi(async (call) => {
    await meanwhile();
    const { requests, adverts } = shown(call);
    const said = adverts.flatMap((text, index) =>
      text in suits ? { n: index + 1, requests: suits[text].map((looking) => requests.indexOf(looking) + 1) } : [],
    );
    return { data: { adverts: said } };
  });
}

async function item(id: number, room = db) {
  const [row] = await room
    .select()
    .from(searchItems)
    .where(and(eq(searchItems.roomId, room.roomId), eq(searchItems.id, id)));
  return row;
}

const matches = (room = db) =>
  room
    .select()
    .from(searchMatches)
    .where(eq(searchMatches.roomId, room.roomId))
    .orderBy(asc(searchMatches.itemId), asc(searchMatches.requestId));

const screenedOut = () =>
  db
    .select({ day: searchDailySources.day, sourceId: searchDailySources.sourceId, count: searchDailySources.screenedOut })
    .from(searchDailySources)
    .where(eq(searchDailySources.roomId, db.roomId))
    .orderBy(asc(searchDailySources.day), asc(searchDailySources.sourceId));

describe('screenNext: when there is nothing to ask', () => {
  it('returns null when no advert is waiting', async () => {
    await addRequest('flat');
    const ai = sorter({});

    expect(await screenNext(db, ai, clock)).toBeNull();
    expect(ai.calls).toHaveLength(0);
  });

  it('gives the adverts back when no request is active', async () => {
    await addRequest('flat', 'paused');
    const id = await addItem('Flat in Berlin', { attempts: 1 });
    const ai = sorter({});

    expect(await screenNext(db, ai, clock)).toEqual({ worked: 0, stop: 'noRequests', unread: false });

    expect(ai.calls).toHaveLength(0);
    expect(await item(id)).toMatchObject({ screenState: 'waiting', attempts: 1, seenBy: [], ...FREE });
  });

  it('is done with adverts that every active request has seen', async () => {
    const flat = await addRequest('flat');
    const id = await addItem('Old sofa', { seenBy: [flat], attempts: 1 });
    const ai = sorter({});

    expect(await screenNext(db, ai, clock)).toEqual({ worked: 1, stop: null, unread: false });

    expect(ai.calls).toHaveLength(0);
    expect(await item(id)).toMatchObject({ screenState: 'done', attempts: 0, seenBy: [flat], ...FREE });
    expect(await matches()).toEqual([]);
    expect(await screenedOut()).toEqual([]);
  });

  it('is not done with them when a request is switched on at that very moment', async () => {
    const flat = await addRequest('flat');
    const sofa = await addRequest('sofa', 'paused');
    const id = await addItem('Old sofa', { seenBy: [flat] });
    // The first transaction takes the adverts, the second one saves them.
    let transactions = 0;
    const transaction: Db['transaction'] = async (...args) => {
      transactions += 1;
      if (transactions === 2) await setRequestState(db, sofa, 'active');
      return db.transaction(...args);
    };
    const room = Object.assign(Object.create(db) as Db, { transaction });

    await screenNext(room, sorter({}), clock);

    expect(await item(id)).toMatchObject({ screenState: 'waiting', seenBy: [flat], ...FREE });
  });
});

describe('screenNext: an ordinary call', () => {
  it('pairs each advert with the requests it could suit', async () => {
    const flat = await addRequest('flat');
    const sofa = await addRequest('sofa');
    const both = await addItem('Flat with a sofa', { attempts: 1, expiresAt: NOW + 3 * DAY_MS });
    const one = await addItem('Old sofa', { attempts: 1, expiresAt: NOW + 5 * DAY_MS });
    const none = await addItem('Night shifts', { attempts: 1 });
    const ai = sorter({ 'Flat with a sofa': ['flat', 'sofa'], 'Old sofa': ['sofa'], 'Night shifts': [] }, () => {
      now += 90_000;
    });

    expect(await screenNext(db, ai, clock)).toEqual({ worked: 3, stop: null, unread: false });

    const pair = { reason: 'screen', state: 'waiting', attempts: 0, rating: 'none', createdAt: NOW + 90_000, ...FREE };
    expect(await matches()).toMatchObject([
      { itemId: both, requestId: flat, expiresAt: NOW + 3 * DAY_MS, ...pair },
      { itemId: both, requestId: sofa, expiresAt: NOW + 3 * DAY_MS, ...pair },
      { itemId: one, requestId: sofa, expiresAt: NOW + 5 * DAY_MS, ...pair },
    ]);
    for (const id of [both, one, none]) {
      expect(await item(id)).toMatchObject({ screenState: 'done', seenBy: [flat, sofa], attempts: 0, ...FREE });
    }
    expect(ai.calls).toHaveLength(1);
    const spent = await db.select().from(searchUsage).where(eq(searchUsage.roomId, db.roomId));
    expect(spent).toMatchObject([{ step: 'screen', requestId: null, state: 'done', createdAt: NOW }]);
  });

  it('shows only the requests that have not seen the advert, and reads the numbers by that list', async () => {
    const flat = await addRequest('flat');
    const sofa = await addRequest('sofa');
    const work = await addRequest('work');
    const id = await addItem('Old sofa', { seenBy: [flat, work] });
    const ai = createFakeAi([{ data: { adverts: [{ n: 1, requests: [1] }] } }]);

    await screenNext(db, ai, clock);

    expect(shown(ai.calls[0])).toEqual({ requests: ['sofa'], adverts: ['Old sofa'] });
    expect(await matches()).toMatchObject([{ itemId: id, requestId: sofa }]);
    // In ascending order: adverts are taken together by the text of this list.
    expect(await item(id)).toMatchObject({ screenState: 'done', seenBy: [flat, sofa, work] });
  });

  it('takes two looks when the requests do not fit one call', async () => {
    const requests: number[] = [];
    for (let n = 0; n <= SCREEN_REQUESTS; n += 1) requests.push(await addRequest(`thing ${n}`));
    const texts = Array.from({ length: SCREEN_BATCH }, (_, n) => `Advert ${n}`);
    const ids: number[] = [];
    for (const text of texts) ids.push(await addItem(text));
    // The first advert suits nothing, the others suit everything they are shown to: the most pairs a call can bring.
    const ai = createFakeAi((call) => {
      const { requests: looking, adverts } = shown(call);
      const all = looking.map((_, index) => index + 1);
      return { data: { adverts: adverts.map((text, index) => ({ n: index + 1, requests: text === texts[0] ? [] : all })) } };
    });

    expect(await screenNext(db, ai, clock)).toEqual({ worked: SCREEN_BATCH, stop: null, unread: false });
    for (const id of ids) {
      expect(await item(id)).toMatchObject({ screenState: 'waiting', seenBy: requests.slice(0, SCREEN_REQUESTS), ...FREE });
    }

    expect(await screenNext(db, ai, clock)).toEqual({ worked: SCREEN_BATCH, stop: null, unread: false });
    for (const id of ids) expect(await item(id)).toMatchObject({ screenState: 'done', seenBy: requests });

    expect(ai.calls.map((call) => shown(call).requests.length)).toEqual([SCREEN_REQUESTS, 1]);
    expect(await matches()).toHaveLength((SCREEN_BATCH - 1) * requests.length);
    expect(await screenedOut()).toEqual([{ day: '2026-12-28', sourceId, count: 1 }]);
  });

  it('counts the adverts that suit nothing: by source, on the day of the answer, once', async () => {
    now = Date.UTC(2026, 11, 28, 23, 59);
    const other = await addSource();
    await addRequest('flat');
    await addItem('Old sofa');
    await addItem('Night shifts');
    await addItem('Flat in Berlin');
    await addItem('Lost cat', { sourceId: other });
    const suits = { 'Old sofa': [], 'Night shifts': [], 'Flat in Berlin': ['flat'], 'Lost cat': [] };
    const counted = [
      { day: '2026-12-29', sourceId, count: 2 },
      { day: '2026-12-29', sourceId: other, count: 1 },
    ];

    await screenNext(db, sorter(suits, () => (now += 2 * 60_000)), clock);
    expect(await screenedOut()).toEqual(counted);

    // Put back in the queue for a new request, they suit nothing again.
    await startRecheck(db, await addRequest('piano'), now);
    expect(await screenNext(db, sorter({ ...suits, 'Flat in Berlin': [] }), clock)).toEqual({ worked: 4, stop: null, unread: false });
    expect(await screenedOut()).toEqual(counted);
  });
});

describe('screenNext: what happens during the call', () => {
  it('leaves the advert waiting for a request switched on meanwhile, and shows it to that one alone', async () => {
    const flat = await addRequest('flat');
    const sofa = await addRequest('sofa', 'paused');
    const id = await addItem('Old sofa');

    await screenNext(db, sorter({ 'Old sofa': [] }, () => setRequestState(db, sofa, 'active')), clock);
    expect(await item(id)).toMatchObject({ screenState: 'waiting', seenBy: [flat], attempts: 0, ...FREE });

    const ai = sorter({ 'Old sofa': ['sofa'] });
    await screenNext(db, ai, clock);
    expect(shown(ai.calls[0]).requests).toEqual(['sofa']);
    expect(await matches()).toMatchObject([{ itemId: id, requestId: sofa }]);
    expect(await item(id)).toMatchObject({ screenState: 'done', seenBy: [flat, sofa] });
  });

  it('forgets a request deleted meanwhile', async () => {
    const flat = await addRequest('flat');
    const sofa = await addRequest('sofa');
    const id = await addItem('Flat with a sofa');
    const ai = sorter({ 'Flat with a sofa': ['flat', 'sofa'] }, () => removeRequest(sofa));

    expect(await screenNext(db, ai, clock)).toEqual({ worked: 1, stop: null, unread: false });

    expect(await matches()).toMatchObject([{ itemId: id, requestId: flat }]);
    expect(await item(id)).toMatchObject({ screenState: 'done', seenBy: [flat] });
  });

  it('does not count a look whose requests are all deleted meanwhile: the next look is still the first', async () => {
    const flat = await addRequest('flat');
    const id = await addItem('Old sofa');
    const replaced = async () => {
      await removeRequest(flat);
      await addRequest('piano');
    };

    await screenNext(db, sorter({ 'Old sofa': [] }, replaced), clock);
    expect(await item(id)).toMatchObject({ screenState: 'waiting', seenBy: [] });
    expect(await screenedOut()).toEqual([]);

    await screenNext(db, sorter({ 'Old sofa': [] }), clock);
    expect(await screenedOut()).toEqual([{ day: '2026-12-28', sourceId, count: 1 }]);
  });

  it.each(['paused', 'archived'] as const)('keeps what is found for a request %s meanwhile', async (state) => {
    const flat = await addRequest('flat');
    const id = await addItem('Flat in Berlin');
    const ai = sorter({ 'Flat in Berlin': ['flat'] }, () => setRequestState(db, flat, state));

    expect(await screenNext(db, ai, clock)).toEqual({ worked: 1, stop: null, unread: false });

    expect(await matches()).toMatchObject([{ itemId: id, requestId: flat, state: 'waiting' }]);
    expect(await item(id)).toMatchObject({ screenState: 'done', seenBy: [flat] });
  });

  it('saves the other adverts when one is deleted meanwhile', async () => {
    const flat = await addRequest('flat');
    const gone = await addItem('Flat in Berlin');
    const left = await addItem('Flat in Riga');
    const ai = sorter({ 'Flat in Berlin': ['flat'], 'Flat in Riga': ['flat'] }, () =>
      db.delete(searchItems).where(and(eq(searchItems.roomId, db.roomId), eq(searchItems.id, gone))),
    );

    expect(await screenNext(db, ai, clock)).toEqual({ worked: 1, stop: null, unread: false });

    expect(await matches()).toMatchObject([{ itemId: left, requestId: flat }]);
    expect(await item(left)).toMatchObject({ screenState: 'done', seenBy: [flat] });
  });

  it('leaves a pair made by a person as it is', async () => {
    const flat = await addRequest('flat');
    const id = await addItem('Flat in Berlin');
    const manual = { itemId: id, requestId: flat, reason: 'manual', rating: 'good', ratingReason: 'Near the office' } as const;
    const ai = sorter({ 'Flat in Berlin': ['flat'] }, () =>
      db.insert(searchMatches).values({ ...manual, roomId: db.roomId, createdAt: NOW - 1, expiresAt: null }),
    );

    expect(await screenNext(db, ai, clock)).toEqual({ worked: 1, stop: null, unread: false });

    expect(await matches()).toMatchObject([{ ...manual, createdAt: NOW - 1, expiresAt: null }]);
    expect(await item(id)).toMatchObject({ screenState: 'done', seenBy: [flat] });
    expect(await screenedOut()).toEqual([]);
  });

  it('saves an answer that came after the claim ran out when nobody else has taken the adverts', async () => {
    const flat = await addRequest('flat');
    const id = await addItem('Flat in Berlin');
    const ai = sorter({ 'Flat in Berlin': ['flat'] }, () => (now += CLAIM_MS));

    expect(await screenNext(db, ai, clock)).toEqual({ worked: 1, stop: null, unread: false });

    expect(await matches()).toMatchObject([{ itemId: id, requestId: flat, createdAt: NOW + CLAIM_MS }]);
    expect(await item(id)).toMatchObject({ screenState: 'done', seenBy: [flat], attempts: 0, ...FREE });
  });

  it('writes nothing when the claim ran out and somebody else took the adverts', async () => {
    await addRequest('flat');
    const ids = [await addItem('Flat in Berlin'), await addItem('Old sofa'), await addItem('Night shifts')];
    const taken: (ItemsClaim | null)[] = [];
    // The third advert gets no answer: its failed try is not ours to count either.
    const ai = sorter({ 'Flat in Berlin': ['flat'], 'Old sofa': [] }, async () => {
      now += CLAIM_MS;
      taken.push(await claimItems(db, now));
    });

    expect(await screenNext(db, ai, clock)).toEqual({ worked: 0, stop: null, unread: false });

    const theirs = { claimToken: taken[0]?.token, claimUntil: now + CLAIM_MS };
    expect(taken[0]?.items).toHaveLength(3);
    for (const id of ids) {
      expect(await item(id)).toMatchObject({ screenState: 'taken', seenBy: [], attempts: 1, ...theirs });
    }
    expect(await matches()).toEqual([]);
    expect(await screenedOut()).toEqual([]);
  });
});

describe('screenNext: an answer that is not there', () => {
  it('counts a failed try for the adverts left without an answer', async () => {
    const flat = await addRequest('flat');
    const answered = await addItem('Flat in Berlin');
    const skipped = await addItem('Old sofa');

    expect(await screenNext(db, sorter({ 'Flat in Berlin': ['flat'] }), clock)).toEqual({ worked: 1, stop: null, unread: false });

    expect(await item(answered)).toMatchObject({ screenState: 'done', seenBy: [flat], attempts: 0, ...FREE });
    expect(await item(skipped)).toMatchObject({ screenState: 'waiting', seenBy: [], attempts: 1, ...FREE });
    expect(await matches()).toMatchObject([{ itemId: answered, requestId: flat }]);
  });

  it('counts it for all of them when the answer is empty', async () => {
    await addRequest('flat');
    const id = await addItem('Old sofa');

    expect(await screenNext(db, sorter({}), clock)).toEqual({ worked: 0, stop: null, unread: true });

    expect(await item(id)).toMatchObject({ screenState: 'waiting', seenBy: [], attempts: 1, ...FREE });
  });

  it.each<{ what: string; step: FakeStep; stop: PortionStop | null; attempts: number; unread?: true }>([
    { what: 'the key is turned down', step: { fail: 'auth' }, stop: 'auth', attempts: 0 },
    { what: 'the service is busy', step: { fail: 'overloaded' }, stop: 'busy', attempts: 0 },
    { what: 'the connection broke halfway', step: { fail: 'network', spent: 'unknown' }, stop: 'busy', attempts: 1 },
    { what: 'the call threw', step: { throw: new Error('boom') }, stop: 'failed', attempts: 1 },
    { what: 'the answer was cut off', step: { fail: 'cutOff' }, stop: null, attempts: 1, unread: true },
  ])('gives the adverts back when $what', async ({ step, stop, attempts, unread = false }) => {
    await addRequest('flat');
    const id = await addItem('Flat in Berlin');
    const ai = createFakeAi([step]);

    expect(await screenNext(db, ai, clock)).toEqual({ worked: 0, stop, unread });

    expect(ai.calls).toHaveLength(1);
    expect(await item(id)).toMatchObject({ screenState: 'waiting', seenBy: [], attempts, ...FREE });
    expect(await matches()).toEqual([]);
    expect(await screenedOut()).toEqual([]);
  });

  it('asks nothing when the money of the month is spent', async () => {
    await setSearchSettings(db, { enabled: true, monthlyLimitUsd: 1 });
    const spent = { month: '2026-12', day: '2026-12-28', step: 'review', state: 'done', costMicroUsd: MICRO_PER_USD } as const;
    await db.insert(searchUsage).values({ ...spent, roomId: db.roomId, model: 'any' });
    await addRequest('flat');
    const id = await addItem('Flat in Berlin');
    const ai = sorter({});

    expect(await screenNext(db, ai, clock)).toEqual({ worked: 0, stop: 'limit', unread: false });

    expect(ai.calls).toHaveLength(0);
    expect(await item(id)).toMatchObject({ screenState: 'waiting', attempts: 0, ...FREE });
  });
});

it('screenNext keeps to its own firm', async () => {
  const other = await addTestRoom(db, 'Other');
  const theirs = await addItem('Flat in Riga', { sourceId: await addSource(other) }, other);
  await addRequest('flat for others', 'active', other);
  const flat = await addRequest('flat');
  const ours = await addItem('Flat in Berlin');
  const ai = sorter({ 'Flat in Berlin': ['flat'], 'Flat in Riga': ['flat'] });

  expect(await screenNext(db, ai, clock)).toEqual({ worked: 1, stop: null, unread: false });

  expect(shown(ai.calls[0])).toEqual({ requests: ['flat'], adverts: ['Flat in Berlin'] });
  // Their active request, which ours has not seen, is no reason to look again.
  expect(await item(ours)).toMatchObject({ screenState: 'done', seenBy: [flat] });
  expect(await item(theirs, other)).toMatchObject({ screenState: 'waiting', seenBy: [], attempts: 0, ...FREE });
  expect(await matches(other)).toEqual([]);
  expect(await screenNext(db, ai, clock)).toBeNull();
});
