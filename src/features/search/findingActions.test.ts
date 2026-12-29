import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseDb, Db } from '@/db';
import { searchItems, searchMatches, searchRequests, searchSources } from '@/db/schema';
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

const { hideFindingAction, rateFindingAction } = await import('./findingActions');

const appDb = globalThis as { hrDb?: BaseDb };
let a: Db;
let b: Db;
let worker: SessionUser;
let mine: number;
let theirs: number;

/** A reviewed finding of a room; returns its id. */
async function finding(db: Db): Promise<number> {
  const [request] = await db
    .insert(searchRequests)
    .values({
      roomId: db.roomId,
      kind: 'other',
      title: 't',
      text: 't',
      brief: { looking: 't', author: '', geography: '', languages: '', extract: [] },
      updatedAt: 1,
    })
    .returning({ id: searchRequests.id });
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
  const [match] = await db
    .insert(searchMatches)
    .values({ roomId: db.roomId, requestId: request.id, itemId: item.id, reason: 'screen', state: 'done', verdict: 'fits' })
    .returning({ id: searchMatches.id });
  return match.id;
}

const read = async (db: Db, id: number) =>
  (
    await db
      .select()
      .from(searchMatches)
      .where(and(eq(searchMatches.id, id), eq(searchMatches.roomId, db.roomId)))
  )[0];

/** The moment the action says its write was over. */
const writtenAt = (answer: Awaited<ReturnType<typeof rateFindingAction | typeof hideFindingAction>>) =>
  answer.ok ? answer.data.at : NaN;

beforeEach(async () => {
  const base = await createBaseTestDb();
  appDb.hrDb = base;
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
  const user = await createUser(a, { login: 'worker', name: 'Worker', password: 'password1' });
  worker = { ...user, isHost: false, roomId: a.roomId, roomName: 'A' };
  currentUser.value = worker;
  await setSearchSettings(a, { enabled: true, monthlyLimitUsd: 100 });
  mine = await finding(a);
  theirs = await finding(b);
  revalidatePath.mockClear();
});

afterEach(() => {
  delete appDb.hrDb;
});

describe('rateFindingAction', () => {
  it('marks a finding for any employee and leaves the list as it is shown', async () => {
    expect(await rateFindingAction({ id: mine, rating: 'bad', reason: ' too far ', [ROOM_FIELD]: a.roomId })).toMatchObject({
      ok: true,
    });
    expect(await read(a, mine)).toMatchObject({ rating: 'bad', ratingReason: 'too far', ratedByUserId: worker.id });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('says when the mark was written', async () => {
    const answer = await rateFindingAction({ id: mine, rating: 'good' });
    const { ratedAt } = await read(a, mine);
    expect(writtenAt(answer)).toBeGreaterThanOrEqual(ratedAt!);
  });

  it('withdraws a mark', async () => {
    await rateFindingAction({ id: mine, rating: 'good' });
    expect(await rateFindingAction({ id: mine, rating: 'none' })).toEqual({
      ok: true,
      data: { removed: false, at: expect.any(Number) },
    });
    expect(await read(a, mine)).toMatchObject({ rating: 'none', ratingReason: null, ratedByUserId: null });
  });

  it('tells a reason that was not given from an emptied one', async () => {
    await rateFindingAction({ id: mine, rating: 'good', reason: 'close to work' });
    await rateFindingAction({ id: mine, rating: 'good' });
    expect(await read(a, mine)).toMatchObject({ rating: 'good', ratingReason: 'close to work' });

    await rateFindingAction({ id: mine, rating: 'good', reason: '' });
    expect(await read(a, mine)).toMatchObject({ rating: 'good', ratingReason: null });
  });

  it('stores a reason without what nobody sees in it', async () => {
    await rateFindingAction({ id: mine, rating: 'bad', reason: '\u200ban agen\u00adcy' });
    expect(await read(a, mine)).toMatchObject({ ratingReason: 'an agency' });

    await rateFindingAction({ id: mine, rating: 'bad', reason: ' \u200b\u2060' });
    expect(await read(a, mine)).toMatchObject({ rating: 'bad', ratingReason: null });
  });

  it('refuses while the search is off', async () => {
    await setSearchSettings(a, { enabled: false, monthlyLimitUsd: 100 });
    expect(await rateFindingAction({ id: mine, rating: 'good' })).toEqual({ ok: false, error: 'search.errors.disabled' });
    expect(await read(a, mine)).toMatchObject({ rating: 'none' });
  });

  it('refuses a page of another room', async () => {
    expect(await rateFindingAction({ id: mine, rating: 'good', [ROOM_FIELD]: b.roomId })).toEqual({
      ok: false,
      error: 'rooms.errors.switched',
    });
    expect(await read(a, mine)).toMatchObject({ rating: 'none' });
  });

  it('does not find a finding of another firm', async () => {
    expect(await rateFindingAction({ id: theirs, rating: 'good' })).toMatchObject({ ok: false, error: 'search.errors.notFound' });
    expect(await read(b, theirs)).toMatchObject({ rating: 'none' });
  });
});

describe('hideFindingAction', () => {
  it('hides and brings back, keeping the mark and the list as it is shown', async () => {
    await rateFindingAction({ id: mine, rating: 'good' });
    expect(await hideFindingAction({ id: mine, hidden: true, [ROOM_FIELD]: a.roomId })).toMatchObject({ ok: true });
    expect(await read(a, mine)).toMatchObject({ hidden: true, rating: 'good' });
    expect(await hideFindingAction({ id: mine, hidden: false })).toMatchObject({ ok: true });
    expect(await read(a, mine)).toMatchObject({ hidden: false });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('says when the finding was written', async () => {
    const before = Date.now();
    const answer = await hideFindingAction({ id: mine, hidden: true });
    expect(writtenAt(answer)).toBeGreaterThanOrEqual(before);
  });

  it('refuses while the search is off, from another room and for another firm', async () => {
    expect(await hideFindingAction({ id: mine, hidden: true, [ROOM_FIELD]: b.roomId })).toMatchObject({
      ok: false,
      error: 'rooms.errors.switched',
    });
    expect(await hideFindingAction({ id: theirs, hidden: true })).toMatchObject({ ok: false, error: 'search.errors.notFound' });
    await setSearchSettings(a, { enabled: false, monthlyLimitUsd: 100 });
    expect(await hideFindingAction({ id: mine, hidden: true })).toMatchObject({ ok: false, error: 'search.errors.disabled' });
    expect(await read(a, mine)).toMatchObject({ hidden: false });
    expect(await read(b, theirs)).toMatchObject({ hidden: false });
  });
});
