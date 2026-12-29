import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseDb, Db } from '@/db';
import { searchItems, searchSources } from '@/db/schema';
import { setOwner } from '@/features/settings/invites';
import { createUser } from '@/features/settings/service';
import type { SessionUser } from '@/lib/auth';
import { ROOM_FIELD } from '@/lib/room-field';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import { setSearchSettings } from './settings';

// Only the session lookup and the page cache are mocked; the app database is pointed at an in-memory one.
const currentUser = vi.hoisted(() => ({ value: null as SessionUser | null }));
vi.mock(import('@/lib/auth'), async (importOriginal) => ({
  ...(await importOriginal()),
  getCurrentUser: async () => currentUser.value,
}));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath }));

const { removeItemAction } = await import('./itemActions');

const appDb = globalThis as { hrDb?: BaseDb };
let a: Db;
let b: Db;
let owner: SessionUser;
let worker: SessionUser;
let mine: number;
let theirs: number;

/** A source with one advert from it; returns the advert's id. */
async function advert(db: Db): Promise<number> {
  const [source] = await db
    .insert(searchSources)
    .values({ roomId: db.roomId, kind: 'manual', externalId: 's', title: 'Group', createdAt: 0 })
    .returning({ id: searchSources.id });
  const [item] = await db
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
  return item.id;
}

const count = async (db: Db) => (await db.select().from(searchItems).where(eq(searchItems.roomId, db.roomId))).length;

beforeEach(async () => {
  const base = await createBaseTestDb();
  appDb.hrDb = base;
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
  const boss = await createUser(a, { login: 'boss', name: 'Boss', password: 'password1' });
  await setOwner(a, boss.id, true);
  owner = { ...boss, isHost: false, roomId: a.roomId, roomName: 'A' };
  const user = await createUser(a, { login: 'worker', name: 'Worker', password: 'password1' });
  worker = { ...user, isHost: false, roomId: a.roomId, roomName: 'A' };
  await setSearchSettings(a, { enabled: true, monthlyLimitUsd: 10 });
  mine = await advert(a);
  theirs = await advert(b);
  currentUser.value = owner;
  revalidatePath.mockClear();
});

afterEach(() => {
  delete appDb.hrDb;
});

describe('removeItemAction', () => {
  it('lets the owner of the room delete an advert and refreshes the section', async () => {
    expect(await removeItemAction({ id: mine, [ROOM_FIELD]: a.roomId })).toMatchObject({ ok: true });
    expect(await count(a)).toBe(0);
    expect(await count(b)).toBe(1);
    expect(revalidatePath).toHaveBeenCalledWith('/search', 'layout');
  });

  it('turns down an ordinary employee', async () => {
    currentUser.value = worker;
    expect(await removeItemAction({ id: mine })).toEqual({ ok: false, error: 'search.errors.ownerOnly' });
    expect(await count(a)).toBe(1);
  });

  it('refuses when the room has no search', async () => {
    await setSearchSettings(a, { enabled: false, monthlyLimitUsd: 10 });
    expect(await removeItemAction({ id: mine })).toEqual({ ok: false, error: 'search.errors.disabled' });
    expect(await count(a)).toBe(1);
  });

  it('refuses a page shown for another room', async () => {
    expect(await removeItemAction({ id: mine, [ROOM_FIELD]: b.roomId })).toEqual({
      ok: false,
      error: 'rooms.errors.switched',
    });
    expect(await count(a)).toBe(1);
  });

  it('says the advert of another room is not found', async () => {
    expect(await removeItemAction({ id: theirs })).toEqual({ ok: false, error: 'search.errors.notFound' });
    expect(await count(b)).toBe(1);
  });
});
