import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDb, createDb, type BaseDb, type Db } from '@/db';
import { migrate } from '@/db/migrate';
import { searchItems, searchMatches, searchSources, searchUsage } from '@/db/schema';
import { addTestRoom, guardRoomScope } from '@/test/db';
import { createFakeAi, FAKE_USAGE, type FakeAi, type FakeStep } from './ai/fake';
import { SEARCH_MODEL } from './ai/models';
import type { AiCall } from './ai/types';
import { costMicroUsd, reserveMicroUsd } from './budget';
import { DAY_MS, MICRO_PER_USD, PORTION_MS, REVIEW_BATCH, SCREEN_BATCH } from './const';
import { PORTION_WORKERS, runPortion, UNREAD_IN_A_ROW } from './portion';
import { screenCall, SCREEN_RULES } from './prompts';
import { queueState } from './queue';
import { activeRequests, createRequest, setRequestState } from './requests';
import { setSearchSettings } from './settings';

const NOW = Date.UTC(2026, 11, 28, 12);
const LIMIT_USD = 100;
/** How long a pretended call waits for its neighbours: enough for a busy machine too. */
const PATIENCE = { timeout: 10_000, interval: 5 };
/** The queue of a firm with one request and nothing left to do. */
const EMPTY = { waitingItems: 0, waitingMatches: 0, taken: 0, failed: 0, activeRequests: 1 };

let dir: string;
let base: BaseDb;
let db: Db;
let sourceId: number;
let now: number;
const clock = () => now;

// A file: in the driver's in-memory database transactions of the same moment fail.
beforeEach(async () => {
  now = NOW;
  dir = await mkdtemp(path.join(tmpdir(), 'hr-search-portion-'));
  base = createDb(`file:${path.join(dir, 'hr.db')}`);
  await migrate(base);
  guardRoomScope(base);
  db = await addTestRoom(base);
  await setSearchSettings(db, { enabled: true, monthlyLimitUsd: LIMIT_USD });
  const [source] = await db
    .insert(searchSources)
    .values({ roomId: db.roomId, kind: 'manual', externalId: 's', title: 'Chat' })
    .returning();
  sourceId = source.id;
});

afterEach(async () => {
  closeDb(base);
  await rm(dir, { recursive: true, force: true });
});

/** A request is told from the others by what it looks for. */
async function addRequest(looking: string): Promise<number> {
  const { id } = await createRequest(
    db,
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
  return id;
}

/** Adverts waiting for the screen, the last one first; returns their texts, "Advert 100" and on. */
async function addAdverts(count: number, from = 100): Promise<string[]> {
  const texts = Array.from({ length: count }, (_, n) => `Advert ${from + n}`);
  const advert = { roomId: db.roomId, sourceId, receivedAt: NOW, textHash: 'hash', expiresAt: NOW + DAY_MS };
  await db.insert(searchItems).values(texts.map((text) => ({ ...advert, externalId: text, text })));
  return texts;
}

const isScreen = (call: AiCall<unknown>) => call.system[0] === SCREEN_RULES;
const textsOf = (call: AiCall<unknown>) => (JSON.parse(call.user) as { text: string }[]).map(({ text }) => text);

/** The quick screen: every advert suits every request, or none of them. */
function sorted(call: AiCall<unknown>, suits: boolean): FakeStep {
  const requests = suits ? (JSON.parse(call.system[1]) as unknown[]).map((_, index) => index + 1) : [];
  return { data: { adverts: textsOf(call).map((_, index) => ({ n: index + 1, requests })) } };
}

/** The detailed review: nothing is clear about any advert. */
function doubted(call: AiCall<unknown>): FakeStep {
  const said = { sought: 'yes', explanation: 'Hard to say.', toClarify: null, facts: [], contacts: [], likeness: 'neither' };
  const answers = [{ c: 1, quote: null, answer: 'unknown' }];
  return { data: { adverts: textsOf(call).map((_, index) => ({ ...said, n: index + 1, answers })) } };
}

const findsAll = (call: AiCall<unknown>) => (isScreen(call) ? sorted(call, true) : doubted(call));
const findsNothing = (call: AiCall<unknown>) => sorted(call, false);

describe('runPortion: nothing to start for', () => {
  it.each([
    { what: 'there is no key', configured: false, adverts: 1, state: 'active', stopped: 'noKey' },
    { what: 'no request is active', configured: true, adverts: 1, state: 'paused', stopped: 'noRequests' },
    { what: 'no request is active and nothing waits', configured: true, adverts: 0, state: 'paused', stopped: null },
    { what: 'nothing waits', configured: true, adverts: 0, state: 'active', stopped: null },
  ] as const)('takes nothing and asks nothing when $what', async ({ configured, adverts, state, stopped }) => {
    await setRequestState(db, await addRequest('flat'), state);
    if (adverts > 0) await addAdverts(adverts);
    const ai = createFakeAi(findsAll, { configured });
    const transaction = vi.spyOn(db, 'transaction');

    expect(await runPortion(db, ai, clock)).toEqual({
      screened: 0,
      reviewed: 0,
      stopped,
      queue: { ...EMPTY, waitingItems: adverts, activeRequests: state === 'active' ? 1 : 0 },
    });

    expect(ai.calls).toHaveLength(0);
    // Not a row was taken, even to be given back at once.
    expect(transaction).not.toHaveBeenCalled();
  });
});

describe('runPortion: the way through the queue', () => {
  it('reviews in the same portion what its first round has found', async () => {
    await addRequest('flat');
    await addAdverts(1);
    const ai = createFakeAi(findsAll);

    expect(await runPortion(db, ai, clock)).toEqual({ screened: 1, reviewed: 1, stopped: null, queue: EMPTY });

    expect(ai.calls.map(isScreen)).toEqual([true, false]);
  });

  it.each([
    { portions: 1, count: 45 },
    { portions: 2, count: 100 },
  ])('asks about every advert and every pair exactly once: $portions at a time, $count adverts', async ({ portions, count }) => {
    const requests = ['flat', 'sofa'];
    for (const looking of requests) await addRequest(looking);
    const adverts = await addAdverts(count);
    const ai = createFakeAi(findsAll);

    const reports = await Promise.all(Array.from({ length: portions }, () => runPortion(db, ai, clock)));

    const askedAbout = ai.calls.filter(isScreen).flatMap(textsOf);
    expect(askedAbout.toSorted()).toEqual(adverts);
    const askedInDetail = ai.calls
      .filter((call) => !isScreen(call))
      .flatMap((call) => {
        const { request } = JSON.parse(call.system[1]) as { request: { looking: string } };
        return textsOf(call).map((text) => `${request.looking}: ${text}`);
      });
    expect(askedInDetail.toSorted()).toEqual(requests.flatMap((looking) => adverts.map((text) => `${looking}: ${text}`)));

    const total = (what: 'screened' | 'reviewed') => reports.reduce((sum, report) => sum + report[what], 0);
    expect(total('screened')).toBe(count);
    expect(total('reviewed')).toBe(2 * count);
    for (const { screened, stopped } of reports) {
      // Each had its share: the portions did run side by side.
      expect(screened).toBeGreaterThan(0);
      expect(stopped).toBeNull();
    }
    expect(await queueState(db, now)).toEqual({ ...EMPTY, activeRequests: 2 });
    const reviewed = and(eq(searchMatches.roomId, db.roomId), eq(searchMatches.state, 'done'));
    expect(await db.$count(searchMatches, reviewed)).toBe(2 * count);
  });

  it('keeps three calls going at once, and no more', async () => {
    await addRequest('flat');
    await addAdverts(5 * SCREEN_BATCH);
    let running = 0;
    let most = 0;
    const ai: FakeAi = createFakeAi(async (call) => {
      running += 1;
      most = Math.max(most, running);
      // One after another the calls would wait here in vain, and the first would fail.
      await vi.waitFor(() => expect(ai.calls.length).toBeGreaterThanOrEqual(PORTION_WORKERS), PATIENCE);
      running -= 1;
      return findsNothing(call);
    });

    expect(await runPortion(db, ai, clock)).toMatchObject({ screened: 5 * SCREEN_BATCH, stopped: null });

    expect(most).toBe(PORTION_WORKERS);
    expect(ai.calls).toHaveLength(5);
  });

  it('starts no round once its time is over, and finishes the one it has started', async () => {
    await addRequest('flat');
    await addAdverts(7 * SCREEN_BATCH);
    // Two rounds take the whole time of a portion.
    const ai = createFakeAi((call, index) => {
      if (index % PORTION_WORKERS === 0) now += PORTION_MS / 2;
      return findsNothing(call);
    });

    expect(await runPortion(db, ai, clock)).toEqual({
      screened: 6 * SCREEN_BATCH,
      reviewed: 0,
      stopped: null,
      queue: { ...EMPTY, waitingItems: SCREEN_BATCH },
    });

    expect(ai.calls).toHaveLength(6);
  });

  it('reviews what is already found before it screens anything new', async () => {
    await addRequest('flat');
    await addAdverts(45);
    // Every portion has the time for one round only.
    const ai = createFakeAi((call, index) => {
      if (index % PORTION_WORKERS === 0) now += PORTION_MS;
      return findsAll(call);
    });
    expect(await runPortion(db, ai, clock)).toMatchObject({ screened: 45, reviewed: 0, queue: { waitingMatches: 45 } });
    await addAdverts(1, 200);

    expect(await runPortion(db, ai, clock)).toEqual({
      screened: 0,
      reviewed: 3 * REVIEW_BATCH,
      stopped: null,
      queue: { ...EMPTY, waitingItems: 1, waitingMatches: 45 - 3 * REVIEW_BATCH },
    });
  });
});

describe('runPortion: what stops it', () => {
  it('stops after the round when the service is busy, and keeps what the others have done', async () => {
    await addRequest('flat');
    await addAdverts(4 * SCREEN_BATCH);
    const ai = createFakeAi((call, index) => (index === 1 ? { fail: 'overloaded' } : findsNothing(call)));

    expect(await runPortion(db, ai, clock)).toEqual({
      screened: 2 * SCREEN_BATCH,
      reviewed: 0,
      stopped: 'busy',
      queue: { ...EMPTY, waitingItems: 2 * SCREEN_BATCH },
    });

    expect(ai.calls).toHaveLength(PORTION_WORKERS);
  });

  it('stops when the service refuses the request, with a try of the adverts counted', async () => {
    await addRequest('flat');
    await addAdverts(4 * SCREEN_BATCH);
    const ai = createFakeAi(() => ({ fail: 'refused' }));

    expect(await runPortion(db, ai, clock)).toMatchObject({ screened: 0, stopped: 'refused' });

    expect(ai.calls).toHaveLength(PORTION_WORKERS);
    const tried = await db
      .select({ attempts: searchItems.attempts })
      .from(searchItems)
      .where(and(eq(searchItems.roomId, db.roomId), eq(searchItems.attempts, 1)));
    expect(tried).toHaveLength(PORTION_WORKERS * SCREEN_BATCH);
  });

  it('names the reason of the first step, whichever came sooner', async () => {
    await addRequest('flat');
    await addAdverts(3 * SCREEN_BATCH);
    const ai = createFakeAi(async (call) => {
      // The newest advert is with the first step.
      if (!textsOf(call).includes('Advert 159')) return { fail: 'overloaded' };
      await sleep(30);
      return { fail: 'auth' };
    });

    expect(await runPortion(db, ai, clock)).toMatchObject({ stopped: 'auth' });
  });

  it('stops when the section is switched off halfway, and gives back untried what it takes after that', async () => {
    await addRequest('flat');
    await addAdverts(SCREEN_BATCH);
    const ai = createFakeAi(async (call) => {
      await setSearchSettings(db, { enabled: false, monthlyLimitUsd: LIMIT_USD });
      return findsAll(call);
    });

    expect(await runPortion(db, ai, clock)).toEqual({
      screened: SCREEN_BATCH,
      reviewed: 0,
      stopped: 'disabled',
      queue: { ...EMPTY, waitingMatches: SCREEN_BATCH },
    });

    expect(ai.calls).toHaveLength(1);
    const untried = and(
      eq(searchMatches.roomId, db.roomId),
      eq(searchMatches.state, 'waiting'),
      eq(searchMatches.attempts, 0),
    );
    expect(await db.$count(searchMatches, untried)).toBe(SCREEN_BATCH);
  });

  it('waits for the others when the database fails one step, then passes the error on', async () => {
    await addRequest('flat');
    await addAdverts(3 * SCREEN_BATCH);
    const inRoom = eq(searchItems.roomId, db.roomId);
    const [{ id }] = await db
      .select({ id: searchItems.id })
      .from(searchItems)
      .where(and(inRoom, eq(searchItems.text, 'Advert 100')));
    await base.run(
      sql.raw(`CREATE TRIGGER broken BEFORE UPDATE ON searchItems WHEN NEW.id = ${id} AND NEW.screenState = 'done'
        BEGIN SELECT RAISE(ABORT, 'broken advert'); END`),
    );
    const ai = createFakeAi(async (call) => {
      // The answers of the others come after the failure.
      if (!textsOf(call).includes('Advert 100')) await sleep(100);
      return findsNothing(call);
    });

    await expect(runPortion(db, ai, clock)).rejects.toMatchObject({
      cause: { message: expect.stringContaining('broken advert') },
    });

    expect(await db.$count(searchItems, and(inRoom, eq(searchItems.screenState, 'done')))).toBe(2 * SCREEN_BATCH);
    expect(ai.calls).toHaveLength(PORTION_WORKERS);
  });
});

/* Such an answer is paid for like any other: one of them costs a try, a row of them must not cost the whole queue. */
describe('runPortion: answers that cannot be read', () => {
  const unreadable: FakeStep = { fail: 'badOutput' };

  it.each<{ what: string; answer: FakeStep }>([
    { what: 'is not of the asked shape', answer: unreadable },
    { what: 'names no adverts', answer: { data: { adverts: [] } } },
  ])('stops when every answer $what, long before the queue is used up', async ({ answer }) => {
    await addRequest('flat');
    await addAdverts(20);
    const ai = createFakeAi(() => answer);

    expect(await runPortion(db, ai, clock)).toEqual({
      screened: 0,
      reviewed: 0,
      stopped: 'unreadable',
      // Two of them went alone in the last round, and that was their third try.
      queue: { ...EMPTY, waitingItems: 18, failed: 2 },
    });

    // All together, three times five, then five and two alone: the round of the sixth call is finished.
    expect(ai.calls).toHaveLength(7);
  });

  it('stops when no review can be read, and keeps what is screened', async () => {
    await addRequest('flat');
    await addAdverts(45);
    const ai = createFakeAi((call) => (isScreen(call) ? findsAll(call) : unreadable));

    expect(await runPortion(db, ai, clock)).toEqual({
      screened: 45,
      reviewed: 0,
      stopped: 'unreadable',
      queue: { ...EMPTY, waitingMatches: 45 },
    });

    expect(ai.calls.filter((call) => !isScreen(call))).toHaveLength(UNREAD_IN_A_ROW);
  });

  it('counts only those in a row: an answer that was read starts the count anew', async () => {
    await addRequest('flat');
    await addAdverts(20);
    const wasRead: boolean[] = [];
    // Several adverts at once are too much for this model; one at a time it sorts all of them but one.
    const ai = createFakeAi((call) => {
      const texts = textsOf(call);
      const reads = texts.length === 1 && texts[0] !== 'Advert 118';
      wasRead.push(reads);
      return reads ? findsNothing(call) : unreadable;
    });

    expect(await runPortion(db, ai, clock)).toEqual({
      screened: 19,
      reviewed: 0,
      stopped: null,
      queue: { ...EMPTY, failed: 1 },
    });

    // Five in a row, one that was read, and then the sixth of all.
    expect(wasRead.slice(0, 7)).toEqual([false, false, false, false, false, true, false]);
  });

  it('gets to the end of the queue when one advert spoils every answer about it', async () => {
    await addRequest('flat');
    await addAdverts(20);
    const ai = createFakeAi((call) => (textsOf(call).includes('Advert 110') ? unreadable : findsNothing(call)));

    expect(await runPortion(db, ai, clock)).toEqual({
      screened: 19,
      reviewed: 0,
      stopped: null,
      queue: { ...EMPTY, failed: 1 },
    });
  });

  it('stops at the sixth in a row even when the same round ends with an answer that was read', async () => {
    await addRequest('flat');
    await addAdverts(20);
    // In the third round five adverts bring the fifth such answer, one alone the sixth, and this one is read.
    const ai = createFakeAi((call) => (textsOf(call).join() === 'Advert 118' ? findsNothing(call) : unreadable));

    expect(await runPortion(db, ai, clock)).toEqual({
      screened: 1,
      reviewed: 0,
      stopped: 'unreadable',
      queue: { ...EMPTY, waitingItems: 18, failed: 1 },
    });

    expect(ai.calls).toHaveLength(UNREAD_IN_A_ROW + 1);
  });

  it('names the reason that stops at once when the same round has both', async () => {
    await addRequest('flat');
    await addAdverts(20);
    // The third round brings the sixth such answer, and the news that the key is turned down.
    const ai = createFakeAi((call) => (textsOf(call).join() === 'Advert 118' ? { fail: 'auth' } : unreadable));

    expect(await runPortion(db, ai, clock)).toMatchObject({ stopped: 'auth' });

    expect(ai.calls).toHaveLength(UNREAD_IN_A_ROW + 1);
  });
});

/* While a call runs, the most it can cost is set aside, so its neighbours may lack money that comes back later. */
describe('runPortion: the money of the month is running out', () => {
  /** Leaves so much of the month's money; `one` is what is set aside for one screening call. */
  async function leave(left: (one: number) => number): Promise<void> {
    const adverts = Array.from({ length: SCREEN_BATCH }, () => ({ sourceTitle: 'Chat', text: 'Advert 100' }));
    const one = reserveMicroUsd(screenCall(await activeRequests(db), adverts)) ?? 0;
    const spent = { month: '2026-12', day: '2026-12-28', step: 'review', state: 'done', model: 'any' } as const;
    const costs = Math.round(LIMIT_USD * MICRO_PER_USD - left(one));
    await db.insert(searchUsage).values({ ...spent, roomId: db.roomId, costMicroUsd: costs });
  }

  /**
   * A model that answers the call number `index` once `asked[index]` calls in all have asked for
   * money: the one that got it holds it until its neighbours are turned down.
   */
  function slow(asked: number[]): { room: Db; ai: FakeAi } {
    let count = 0;
    const all = async (query: SQL) => {
      const rows = await db.all(query);
      count += 1;
      return rows;
    };
    const ai = createFakeAi(async (call, index) => {
      await vi.waitFor(() => expect(count).toBe(asked[index]), PATIENCE);
      return findsNothing(call);
    });
    return { room: Object.assign(Object.create(db) as Db, { all }), ai };
  }

  it('goes on while one call of a round has enough', async () => {
    await addRequest('flat');
    await addAdverts(3 * SCREEN_BATCH);
    await leave((one) => 1.5 * one);
    const { room, ai } = slow([3, 5, 6]);

    expect(await runPortion(room, ai, clock)).toEqual({
      screened: 3 * SCREEN_BATCH,
      reviewed: 0,
      stopped: null,
      queue: EMPTY,
    });

    expect(ai.calls).toHaveLength(3);
  });

  it('stops when no call of a round has enough, and counts no failed tries', async () => {
    await addRequest('flat');
    await addAdverts(3 * SCREEN_BATCH);
    // After the first answer is paid for, there is a little less than one call needs.
    await leave((one) => one + (costMicroUsd(SEARCH_MODEL, FAKE_USAGE) ?? 0) / 2);
    const { room, ai } = slow([3]);

    expect(await runPortion(room, ai, clock)).toEqual({
      screened: SCREEN_BATCH,
      reviewed: 0,
      stopped: 'limit',
      queue: { ...EMPTY, waitingItems: 2 * SCREEN_BATCH },
    });

    expect(ai.calls).toHaveLength(1);
    const untried = and(
      eq(searchItems.roomId, db.roomId),
      eq(searchItems.screenState, 'waiting'),
      eq(searchItems.attempts, 0),
    );
    expect(await db.$count(searchItems, untried)).toBe(2 * SCREEN_BATCH);
  });
});
