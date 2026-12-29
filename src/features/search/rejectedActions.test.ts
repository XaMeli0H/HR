import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseDb, Db } from '@/db';
import { searchItems, searchMatches, searchRequests, searchSources } from '@/db/schema';
import { createUser } from '@/features/settings/service';
import type { SessionUser } from '@/lib/auth';
import { ROOM_FIELD } from '@/lib/room-field';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import { setSearchSettings } from './settings';
import type { SearchRequestState } from './types';

// Only the session lookup and the page cache are mocked; the app database is pointed at an in-memory one.
const currentUser = vi.hoisted(() => ({ value: null as SessionUser | null }));
vi.mock(import('@/lib/auth'), async (importOriginal) => ({
  ...(await importOriginal()),
  getCurrentUser: async () => currentUser.value,
}));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath }));

const { promoteItemAction } = await import('./rejectedActions');

const appDb = globalThis as { hrDb?: BaseDb };
let a: Db;
let b: Db;
let worker: SessionUser;
let item: number;
let request: number;
let theirItem: number;

async function addRequest(db: Db, state: SearchRequestState = 'active'): Promise<number> {
  const [row] = await db
    .insert(searchRequests)
    .values({
      roomId: db.roomId,
      kind: 'other',
      title: 't',
      text: 't',
      brief: { looking: 't', author: '', geography: '', languages: '', extract: [] },
      state,
      updatedAt: 1,
    })
    .returning({ id: searchRequests.id });
  return row.id;
}

/** A rejected advert of a room; returns its id. */
async function addItem(db: Db): Promise<number> {
  const [source] = await db
    .insert(searchSources)
    .values({ roomId: db.roomId, kind: 'manual', externalId: 's', title: 'Group', createdAt: 0 })
    .returning({ id: searchSources.id });
  const [row] = await db
    .insert(searchItems)
    .values({
      roomId: db.roomId,
      sourceId: source.id,
      externalId: 'i',
      text: 'an advert',
      receivedAt: 0,
      textHash: 'h',
      screenState: 'done',
      expiresAt: 1,
    })
    .returning({ id: searchItems.id });
  return row.id;
}

const matches = (db: Db) => db.select().from(searchMatches).where(eq(searchMatches.roomId, db.roomId));

beforeEach(async () => {
  const base = await createBaseTestDb();
  appDb.hrDb = base;
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
  const user = await createUser(a, { login: 'worker', name: 'Worker', password: 'password1' });
  worker = { ...user, isHost: false, roomId: a.roomId, roomName: 'A' };
  await setSearchSettings(a, { enabled: true, monthlyLimitUsd: 10 });
  request = await addRequest(a);
  item = await addItem(a);
  theirItem = await addItem(b);
  currentUser.value = worker;
  revalidatePath.mockClear();
});

afterEach(() => {
  delete appDb.hrDb;
});

describe('promoteItemAction', () => {
  it('takes the advert into the findings, marked good, and leaves the list where it is', async () => {
    expect(await promoteItemAction({ itemId: item, requestId: request, [ROOM_FIELD]: a.roomId })).toMatchObject({
      ok: true,
    });
    expect(await matches(a)).toMatchObject([
      { itemId: item, requestId: request, rating: 'good', ratedByUserId: worker.id, reason: 'manual' },
    ]);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('says when the finding was written', async () => {
    const answer = await promoteItemAction({ itemId: item, requestId: request });
    const [match] = await matches(a);
    expect(answer).toEqual({ ok: true, data: { at: expect.any(Number) } });
    expect(answer.ok && answer.data.at).toBeGreaterThanOrEqual(match.ratedAt!);
  });

  it('refuses an archived request and writes nothing', async () => {
    const archived = await addRequest(a, 'archived');
    expect(await promoteItemAction({ itemId: item, requestId: archived })).toEqual({
      ok: false,
      error: 'search.errors.archived',
    });
    expect(await matches(a)).toEqual([]);
  });

  it('says the advert of another room is not found and writes nothing', async () => {
    expect(await promoteItemAction({ itemId: theirItem, requestId: request })).toEqual({
      ok: false,
      error: 'search.errors.notFound',
    });
    expect(await matches(a)).toEqual([]);
    expect(await matches(b)).toEqual([]);
  });

  it('refuses when the room has no search', async () => {
    await setSearchSettings(a, { enabled: false, monthlyLimitUsd: 10 });
    expect(await promoteItemAction({ itemId: item, requestId: request })).toEqual({
      ok: false,
      error: 'search.errors.disabled',
    });
    expect(await matches(a)).toEqual([]);
  });

  it('refuses a page shown for another room', async () => {
    expect(await promoteItemAction({ itemId: item, requestId: request, [ROOM_FIELD]: b.roomId })).toEqual({
      ok: false,
      error: 'rooms.errors.switched',
    });
    expect(await matches(a)).toEqual([]);
  });

  it.each([0, -1, 1.5])('refuses the number %s', async (bad) => {
    expect(await promoteItemAction({ itemId: bad, requestId: request })).toMatchObject({ ok: false });
    expect(await promoteItemAction({ itemId: item, requestId: bad })).toMatchObject({ ok: false });
    expect(await matches(a)).toEqual([]);
  });
});
