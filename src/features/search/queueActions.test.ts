import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseDb, Db } from '@/db';
import { searchItems, searchMatches, searchRequests, searchSources } from '@/db/schema';
import { createUser } from '@/features/settings/service';
import type { SessionUser } from '@/lib/auth';
import { ROOM_FIELD } from '@/lib/room-field';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import { DAY_MS, MAX_ATTEMPTS } from './const';
import { setSearchSettings } from './settings';

// Only the session lookup and the page cache are mocked; the app database is pointed at an in-memory one.
const currentUser = vi.hoisted(() => ({ value: null as SessionUser | null }));
vi.mock(import('@/lib/auth'), async (importOriginal) => ({
  ...(await importOriginal()),
  getCurrentUser: async () => currentUser.value,
}));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath }));

const { retryFailedAction } = await import('./queueActions');

const appDb = globalThis as { hrDb?: BaseDb };
let a: Db;
let b: Db;

/** An advert the screen has given up on, and a pair the review has. */
async function addFailed(db: Db): Promise<void> {
  const roomId = db.roomId;
  const [source] = await db
    .insert(searchSources)
    .values({ roomId, kind: 'manual', externalId: 's', title: 'Group', createdAt: 0 })
    .returning({ id: searchSources.id });
  const [request] = await db
    .insert(searchRequests)
    .values({
      roomId,
      kind: 'other',
      title: 't',
      text: 't',
      brief: { looking: 't', author: '', geography: '', languages: '', extract: [] },
      state: 'active',
      updatedAt: 1,
    })
    .returning({ id: searchRequests.id });
  const advert = {
    roomId,
    sourceId: source.id,
    text: 'an advert',
    receivedAt: 0,
    textHash: 'h',
    expiresAt: Date.now() + DAY_MS,
  };
  const [, screened] = await db
    .insert(searchItems)
    .values([
      { ...advert, externalId: 'unread', screenState: 'error', attempts: MAX_ATTEMPTS },
      { ...advert, externalId: 'screened', screenState: 'done' },
    ])
    .returning({ id: searchItems.id });
  await db.insert(searchMatches).values({
    roomId,
    requestId: request.id,
    itemId: screened.id,
    reason: 'screen',
    state: 'error',
    attempts: MAX_ATTEMPTS,
  });
}

/** Where both adverts and the pair of a room are. */
async function queued(db: Db): Promise<{ state: string; attempts: number }[]> {
  const items = await db
    .select({ state: searchItems.screenState, attempts: searchItems.attempts })
    .from(searchItems)
    .where(eq(searchItems.roomId, db.roomId))
    .orderBy(searchItems.id);
  const matches = await db
    .select({ state: searchMatches.state, attempts: searchMatches.attempts })
    .from(searchMatches)
    .where(eq(searchMatches.roomId, db.roomId));
  return [...items, ...matches];
}

/** What a page of this room sends. */
function sentFrom(db: Db): FormData {
  const form = new FormData();
  form.set(ROOM_FIELD, String(db.roomId));
  return form;
}

const FAILED = [
  { state: 'error', attempts: MAX_ATTEMPTS },
  { state: 'done', attempts: 0 },
  { state: 'error', attempts: MAX_ATTEMPTS },
];

beforeEach(async () => {
  const base = await createBaseTestDb();
  appDb.hrDb = base;
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
  const user = await createUser(a, { login: 'worker', name: 'Worker', password: 'password1' });
  currentUser.value = { ...user, isHost: false, roomId: a.roomId, roomName: 'A' };
  await setSearchSettings(a, { enabled: true, monthlyLimitUsd: 10 });
  await addFailed(a);
  await addFailed(b);
  revalidatePath.mockClear();
});

afterEach(() => {
  delete appDb.hrDb;
});

describe('retryFailedAction', () => {
  it('puts what has failed back into both queues and says how many wait now', async () => {
    expect(await retryFailedAction(sentFrom(a))).toEqual({
      ok: true,
      data: { waitingItems: 1, waitingMatches: 1, taken: 0, failed: 0, activeRequests: 1 },
    });
    expect(await queued(a)).toEqual([
      { state: 'waiting', attempts: 0 },
      { state: 'done', attempts: 0 },
      { state: 'waiting', attempts: 0 },
    ]);
    expect(await queued(b)).toEqual(FAILED);
    // The person may be reading a card of the list right now.
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('refuses when the search is off', async () => {
    await setSearchSettings(a, { enabled: false, monthlyLimitUsd: 10 });
    expect(await retryFailedAction(sentFrom(a))).toEqual({ ok: false, error: 'search.errors.disabled' });
    expect(await queued(a)).toEqual(FAILED);
  });

  it('refuses a page of another room', async () => {
    expect(await retryFailedAction(sentFrom(b))).toEqual({ ok: false, error: 'rooms.errors.switched' });
    expect(await queued(a)).toEqual(FAILED);
    expect(await queued(b)).toEqual(FAILED);
  });
});
