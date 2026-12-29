import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseDb, Db } from '@/db';
import { searchItems, searchRequests, searchSources } from '@/db/schema';
import { setOwner } from '@/features/settings/invites';
import { createUser } from '@/features/settings/service';
import type { SessionUser } from '@/lib/auth';
import { addTestRoom, createBaseTestDb } from '@/test/db';

// Only the session lookup and the page cache are mocked; the app database is pointed at an in-memory one.
const currentUser = vi.hoisted(() => ({ value: null as SessionUser | null }));
vi.mock(import('@/lib/auth'), async (importOriginal) => ({
  ...(await importOriginal()),
  getCurrentUser: async () => currentUser.value,
}));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

const { wipeRoomSearchAction } = await import('./hostActions');

const appDb = globalThis as { hrDb?: BaseDb };
let a: Db;
let b: Db;
let owner: SessionUser;

/** A request, a source and an advert from it. */
async function collect(db: Db): Promise<void> {
  await db.insert(searchRequests).values({
    roomId: db.roomId,
    kind: 'other',
    title: 't',
    text: 't',
    brief: { looking: 't', author: '', geography: '', languages: '', extract: [] },
    updatedAt: 1,
  });
  const [source] = await db
    .insert(searchSources)
    .values({ roomId: db.roomId, kind: 'manual', externalId: 's', title: 'Group', createdAt: 0 })
    .returning({ id: searchSources.id });
  await db.insert(searchItems).values({
    roomId: db.roomId,
    sourceId: source.id,
    externalId: 'i',
    text: 'an advert',
    receivedAt: 0,
    textHash: 'h',
    screenState: 'done',
    expiresAt: 1,
  });
}

/** How many requests, sources and adverts the room has. */
const collected = async (db: Db) => [
  (await db.select().from(searchRequests).where(eq(searchRequests.roomId, db.roomId))).length,
  (await db.select().from(searchSources).where(eq(searchSources.roomId, db.roomId))).length,
  (await db.select().from(searchItems).where(eq(searchItems.roomId, db.roomId))).length,
];

beforeEach(async () => {
  const base = await createBaseTestDb();
  appDb.hrDb = base;
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
  const user = await createUser(a, { login: 'boss', name: 'Boss', password: 'password1' });
  await setOwner(a, user.id, true);
  owner = { ...user, isHost: false, roomId: a.roomId, roomName: 'A' };
  await collect(a);
  await collect(b);
});

afterEach(() => {
  delete appDb.hrDb;
});

describe('wipeRoomSearchAction', () => {
  it('turns down the owner of the room and keeps what the room collected', async () => {
    currentUser.value = owner;
    expect(await wipeRoomSearchAction({ id: a.roomId })).toEqual({ ok: false, error: 'common.errors.unauthorized' });
    expect(await collected(a)).toEqual([1, 1, 1]);
  });

  it('erases what the named room collected for a host and leaves the other', async () => {
    currentUser.value = { ...owner, isHost: true, roomId: null, roomName: null };
    expect(await wipeRoomSearchAction({ id: a.roomId })).toMatchObject({ ok: true });
    expect(await collected(a)).toEqual([0, 0, 0]);
    expect(await collected(b)).toEqual([1, 1, 1]);
  });

  it('says a room that is not there is not found', async () => {
    currentUser.value = { ...owner, isHost: true, roomId: null, roomName: null };
    expect(await wipeRoomSearchAction({ id: 12345 })).toMatchObject({ ok: false, error: 'rooms.errors.notFound' });
    expect(await collected(a)).toEqual([1, 1, 1]);
  });
});
