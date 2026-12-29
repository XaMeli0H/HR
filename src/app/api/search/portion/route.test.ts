import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { and, eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { closeDb, createDb, type BaseDb, type Db } from '@/db';
import { migrate } from '@/db/migrate';
import { searchItems, searchSources } from '@/db/schema';
import { createFakeAi, type FakeAi } from '@/features/search/ai/fake';
import { cleanupIfDue } from '@/features/search/cleanup';
import { AI_TIMEOUT_MS, DAY_MS, PORTION_MS } from '@/features/search/const';
import type { PortionReport } from '@/features/search/portion';
import { queueState } from '@/features/search/queue';
import { readAnswer } from '@/features/search/queueView';
import { createRequest } from '@/features/search/requests';
import { setSearchSettings } from '@/features/search/settings';
import type { SessionUser } from '@/lib/auth';
import { ROOM_FIELD } from '@/lib/room-field';
import { addTestRoom, guardRoomScope } from '@/test/db';

// Made up are the session lookup, the model and Next's `after`, which keeps its tasks here.
// The app database is a fresh file: a portion runs several transactions at once.
const made = vi.hoisted(() => ({
  user: null as SessionUser | null,
  ai: null as FakeAi | null,
  later: [] as unknown[],
  /** what `after` throws instead of keeping a task */
  laterFails: null as Error | null,
  /** stands in for the portion, for the tests that decide how long it takes */
  portion: null as (() => Promise<PortionReport>) | null,
}));
vi.mock(import('@/features/search/portion'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, runPortion: (...args) => (made.portion ? made.portion() : actual.runPortion(...args)) };
});
vi.mock(import('@/features/search/cleanup'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, cleanupIfDue: vi.fn(actual.cleanupIfDue) };
});
vi.mock(import('@/lib/auth'), async (importOriginal) => ({
  ...(await importOriginal()),
  getCurrentUser: async () => made.user,
}));
vi.mock(import('@/features/search/ai'), async (importOriginal) => ({
  ...(await importOriginal()),
  searchAi: () => made.ai!,
}));
vi.mock(import('next/server'), async (importOriginal) => ({
  ...(await importOriginal()),
  after: (task: unknown) => {
    if (made.laterFails) throw made.laterFails;
    made.later.push(task);
  },
}));

const { maxDuration, POST } = await import('./route');

const ADDRESS = 'http://localhost/api/search/portion';
/** The queue every room starts with: one request, and one advert to sort. */
const WAITING = { waitingItems: 1, waitingMatches: 0, taken: 0, failed: 0, activeRequests: 1 };

const shared = globalThis as unknown as { hrDb?: BaseDb; hrSearchCleanedAt?: number };
let dir: string;
let base: BaseDb;
let db: Db;
let ai: FakeAi;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'hr-search-route-'));
  base = createDb(`file:${path.join(dir, 'hr.db')}`);
  await migrate(base);
  guardRoomScope(base);
  shared.hrDb = base;
  delete shared.hrSearchCleanedAt;
  db = await addSearchRoom('Room A');

  // The answers of the quick screen and of the review: the advert may suit the request.
  const said = { sought: 'yes', explanation: 'Hard to say.', toClarify: null, facts: [], contacts: [], likeness: 'neither' };
  ai = createFakeAi([
    { data: { adverts: [{ n: 1, requests: [1] }] } },
    { data: { adverts: [{ ...said, n: 1, answers: [{ c: 1, quote: null, answer: 'unknown' }] }] } },
  ]);
  made.ai = ai;
  made.user = { id: 1, login: 'boss', name: 'Boss', isHost: false, roomId: db.roomId, roomName: 'Room A' };
  made.later = [];
  made.laterFails = null;
  made.portion = null;
  vi.mocked(cleanupIfDue).mockClear();
});

afterEach(async () => {
  delete shared.hrDb;
  delete shared.hrSearchCleanedAt;
  closeDb(base);
  await rm(dir, { recursive: true, force: true });
});

/** A room with the search turned on, one request and one advert waiting. */
async function addSearchRoom(name: string): Promise<Db> {
  const room = await addTestRoom(base, name);
  await setSearchSettings(room, { enabled: true, monthlyLimitUsd: 100 });
  await createRequest(
    room,
    {
      kind: 'other',
      title: 'Flats',
      text: 'A flat to rent',
      brief: { looking: 'A flat', author: '', geography: '', languages: '', extract: [] },
      language: 'en',
      vacancyId: null,
      conditions: [{ kind: 'must', text: 'The flat is to rent', origin: 'user', state: 'active' }],
    },
    null,
    Date.now(),
  );
  await addAdvert(room, 'new', Date.now() + DAY_MS);
  return room;
}

async function addAdvert(room: Db, name: string, expiresAt: number, attempts = 0): Promise<void> {
  const { roomId } = room;
  const [source] = await room
    .insert(searchSources)
    .values({ roomId, kind: 'manual', externalId: name, title: 'Chat' })
    .returning();
  await room.insert(searchItems).values({
    roomId,
    sourceId: source.id,
    externalId: name,
    text: `The ${name} flat`,
    textHash: name,
    receivedAt: expiresAt - DAY_MS,
    expiresAt,
    attempts,
  });
}

/** What the open page sends: the room it was shown for. */
function portionRequest(
  headers: Record<string, string> = {},
  room: number = db.roomId,
  signal?: AbortSignal,
): Request {
  const body = new FormData();
  body.set(ROOM_FIELD, String(room));
  return new Request(ADDRESS, { method: 'POST', body, headers, signal });
}

describe('POST /api/search/portion: refusals', () => {
  /** It says why, asks the model nothing, leaves the queue as it was and starts no cleanup. */
  async function expectRefusal(response: Response, status: number, error: string): Promise<void> {
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ ok: false, error });
    expect(response.headers.get('cache-control')).toBe('no-store, no-transform');
    expect(ai.calls).toHaveLength(0);
    expect(await queueState(db, Date.now())).toEqual(WAITING);
    expect(made.later).toHaveLength(0);
  }

  it('answers 401 when nobody is signed in', async () => {
    made.user = null;
    await expectRefusal(await POST(portionRequest()), 401, 'common.errors.unauthorized');
  });

  it('answers 401 to a host who has not entered a room', async () => {
    made.user = { id: 99, login: 'host', name: 'Host', isHost: true, roomId: null, roomName: null };
    await expectRefusal(await POST(portionRequest()), 401, 'common.errors.unauthorized');
  });

  it.each<Record<string, string>>([
    { origin: 'https://evil.example', host: 'localhost' },
    { origin: 'http://localhost', host: 'localhost', 'sec-fetch-site': 'cross-site' },
  ])('answers 403 to a request from another site: %o', async (headers) => {
    await expectRefusal(await POST(portionRequest(headers)), 403, 'common.errors.unauthorized');
  });

  it('answers 400 to a body that is not a form', async () => {
    const response = await POST(new Request(ADDRESS, { method: 'POST', body: '{}' }));
    await expectRefusal(response, 400, 'common.errors.invalid');
  });

  it('answers 409 to a page shown for another room', async () => {
    await expectRefusal(await POST(portionRequest({}, db.roomId + 1)), 409, 'rooms.errors.switched');
  });

  it('answers 400 when the search of the room is turned off', async () => {
    await setSearchSettings(db, { enabled: false, monthlyLimitUsd: 100 });
    await expectRefusal(await POST(portionRequest()), 400, 'search.errors.disabled');
  });
});

describe('POST /api/search/portion', () => {
  it('sorts the adverts of its own room and says what is left', async () => {
    const other = await addSearchRoom('Room B');

    const headers = { origin: 'http://localhost', host: 'localhost', 'sec-fetch-site': 'same-origin' };
    const response = await POST(portionRequest(headers));

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store, no-transform');
    expect(await response.json()).toEqual({
      ok: true,
      data: { screened: 1, reviewed: 1, stopped: null, queue: { ...WAITING, waitingItems: 0 } },
    });
    expect(ai.calls).toHaveLength(2);
    expect(await queueState(other, Date.now())).toEqual(WAITING);
  });

  it('sweeps out old adverts only after the answer', async () => {
    await addAdvert(db, 'old', Date.now() - DAY_MS);
    const old = and(eq(searchItems.roomId, db.roomId), eq(searchItems.externalId, 'old'));

    expect((await POST(portionRequest())).status).toBe(200);

    expect(await db.$count(searchItems, old)).toBe(1);
    expect(made.later).toHaveLength(1);
    await (made.later[0] as () => Promise<void>)();
    expect(await db.$count(searchItems, old)).toBe(0);
  });

  it('answers 500 without the details when something breaks, logs it and starts no cleanup', async () => {
    await base.run(sql.raw('DROP TABLE searchMatches'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await POST(portionRequest());

      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ ok: false, error: 'common.errors.unknown' });
      expect(response.headers.get('cache-control')).toBe('no-store, no-transform');
      expect(logged).toHaveBeenCalledOnce();
      expect(made.later).toHaveLength(0);
    } finally {
      logged.mockRestore();
    }
  });

  it('answers 500 when one step breaks, with the answers of the others saved', async () => {
    // Tried once before, it is not taken together with the new one.
    await addAdvert(db, 'broken', Date.now() + DAY_MS, 1);
    await base.run(
      sql.raw(`CREATE TRIGGER broken BEFORE UPDATE ON searchItems WHEN NEW.externalId = 'broken' AND NEW.screenState = 'done'
        BEGIN SELECT RAISE(ABORT, 'broken advert'); END`),
    );
    const slow = createFakeAi(async (call) => {
      // The answer about the new one comes after the failure.
      if (call.user.includes('The new flat')) await sleep(100);
      return { data: { adverts: [{ n: 1, requests: [] }] } };
    });
    made.ai = slow;
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await POST(portionRequest());

      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ ok: false, error: 'common.errors.unknown' });
      expect(slow.calls).toHaveLength(2);
      const sorted = and(eq(searchItems.roomId, db.roomId), eq(searchItems.screenState, 'done'));
      expect(await db.select({ name: searchItems.externalId }).from(searchItems).where(sorted)).toEqual([{ name: 'new' }]);
      expect(logged).toHaveBeenCalledOnce();
      expect(made.later).toHaveLength(0);
    } finally {
      logged.mockRestore();
    }
  });

  it('gives the report of a portion even when the cleanup cannot be arranged, and logs that', async () => {
    made.laterFails = new Error('nowhere to wait');
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await POST(portionRequest());

      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ ok: true, data: { screened: 1, reviewed: 1, stopped: null } });
      expect(logged).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^search: /), made.laterFails);
    } finally {
      logged.mockRestore();
    }
  });

  it('has the time to finish the calls a portion starts last', () => {
    expect(maxDuration * 1000).toBeGreaterThan(PORTION_MS + AI_TIMEOUT_MS);
  });
});

describe('POST /api/search/portion: a portion that takes long', () => {
  const REPORT: PortionReport = { screened: 1, reviewed: 0, stopped: null, queue: { ...WAITING, waitingItems: 0 } };
  let logged: MockInstance<typeof console.error>;

  beforeEach(() => {
    // Only the timers: the database and the form are read for real.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    logged.mockRestore();
    vi.useRealTimers();
  });

  /** A request whose portion has started and ends when the test says. */
  async function startPortion() {
    const portion = Promise.withResolvers<PortionReport>();
    const started = Promise.withResolvers<void>();
    // Each run is paid for, so the tests of the long way count them.
    const run = vi.fn(() => {
      started.resolve();
      return portion.promise;
    });
    made.portion = run;
    const answer = { response: null as Response | null };
    const page = new AbortController();
    const pending = POST(portionRequest({}, db.roomId, page.signal)).then((response) => (answer.response = response));
    await started.promise;
    return { portion, pending, answer, page, run };
  }

  const sweep = () => (made.later[0] as () => Promise<void>)();
  const text = (chunk: { value?: Uint8Array }) => new TextDecoder().decode(chunk.value);

  it('answers a portion done within 10 s with nothing but the JSON', async () => {
    const { portion, pending, answer } = await startPortion();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(answer.response).toBeNull();
    portion.resolve(REPORT);

    const response = await pending;

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store, no-transform');
    expect(await response.text()).toBe(JSON.stringify({ ok: true, data: REPORT }));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('sends 1024 spaces at the 10th second and one every 10 s after, then the report', async () => {
    const { portion, pending, answer, run } = await startPortion();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(answer.response).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(answer.response).not.toBeNull();

    const response = await pending;
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(response.headers.get('cache-control')).toBe('no-store, no-transform');
    const copy = response.clone();
    const reader = response.body!.getReader();
    // Safari holds back the start of an answer until it has 1024 bytes of it.
    expect(text(await reader.read())).toBe(' '.repeat(1024));

    let second: string | null = null;
    const next = reader.read().then((chunk) => (second = text(chunk)));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(second).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(await next).toBe(' ');

    await vi.advanceTimersByTimeAsync(5_000);
    portion.resolve(REPORT);
    expect(text(await reader.read())).toBe(JSON.stringify({ ok: true, data: REPORT }));
    expect((await reader.read()).done).toBe(true);
    const body: unknown = await copy.json();
    expect(body).toEqual({ ok: true, data: REPORT });
    expect(readAnswer(body)).toEqual({ type: 'report', report: REPORT });
    expect(vi.getTimerCount()).toBe(0);
    expect(run).toHaveBeenCalledOnce();
  });

  it('tells a late failure in the body alone, logs it once and starts no cleanup', async () => {
    const { portion, pending, run } = await startPortion();
    await vi.advanceTimersByTimeAsync(15_000);
    const response = await pending;
    const broken = new Error('broken portion');
    portion.reject(broken);

    const body: unknown = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store, no-transform');
    expect(body).toEqual({ ok: false, error: 'common.errors.unknown' });
    expect(readAnswer(body)).toEqual({ type: 'denied', error: 'common.errors.unknown' });
    await sweep();
    expect(cleanupIfDue).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalledExactlyOnceWith(broken);
    expect(vi.getTimerCount()).toBe(0);
    expect(run).toHaveBeenCalledOnce();
  });

  it('sweeps once, and only after the portion has ended', async () => {
    const { portion, pending } = await startPortion();
    await vi.advanceTimersByTimeAsync(15_000);
    const response = await pending;
    expect(made.later).toHaveLength(1);
    const swept = sweep();
    await vi.advanceTimersByTimeAsync(0);
    expect(cleanupIfDue).not.toHaveBeenCalled();

    portion.resolve(REPORT);
    await swept;

    expect(cleanupIfDue).toHaveBeenCalledOnce();
    await response.text();
  });

  it('starts no timer for a page closed before the 10th second, and still finishes and sweeps', async () => {
    const { portion, pending, page, run } = await startPortion();
    await vi.advanceTimersByTimeAsync(5_000);
    page.abort();
    await vi.advanceTimersByTimeAsync(5_000);
    const response = await pending;
    expect(vi.getTimerCount()).toBe(0);
    expect(response.body).toBeNull();
    const swept = sweep();

    portion.resolve(REPORT);
    await swept;

    expect(cleanupIfDue).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledOnce();
    expect(logged).not.toHaveBeenCalled();
  });

  it('finishes and sweeps after the page is closed, writing to nobody', async () => {
    const { portion, pending, run } = await startPortion();
    await vi.advanceTimersByTimeAsync(15_000);
    const reader = (await pending).body!.getReader();
    await reader.read();
    await reader.cancel();
    expect(vi.getTimerCount()).toBe(0);
    const swept = sweep();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(cleanupIfDue).not.toHaveBeenCalled();

    portion.resolve(REPORT);
    await swept;

    expect(cleanupIfDue).toHaveBeenCalledOnce();
    expect(logged).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledOnce();
  });

  it('gives a late report even when the cleanup cannot be arranged', async () => {
    made.laterFails = new Error('nowhere to wait');
    const { portion, pending } = await startPortion();
    await vi.advanceTimersByTimeAsync(10_000);
    const response = await pending;
    portion.resolve(REPORT);

    expect(await response.json()).toEqual({ ok: true, data: REPORT });
    expect(logged).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^search: /), made.laterFails);
  });
});
