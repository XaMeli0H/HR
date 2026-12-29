import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseDb, Db } from '@/db';
import { searchItems, searchRequests, searchSources } from '@/db/schema';
import { createUser } from '@/features/settings/service';
import type { SessionUser } from '@/lib/auth';
import { ROOM_FIELD } from '@/lib/room-field';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import { MAX_PASTE_ITEMS } from './const';
import { PASTE_TEXT_MAX } from './pasteSchema';
import { setSearchSettings } from './settings';

// Only the session lookup and the page cache are mocked; the app database is pointed at an in-memory one.
const currentUser = vi.hoisted(() => ({ value: null as SessionUser | null }));
vi.mock(import('@/lib/auth'), async (importOriginal) => ({
  ...(await importOriginal()),
  getCurrentUser: async () => currentUser.value,
}));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath }));

const { pasteAdvertsAction } = await import('./pasteActions');

const TEXT = 'Сдаётся светлая квартира в центре города';

const appDb = globalThis as { hrDb?: BaseDb };
let a: Db;
let b: Db;

const count = async (db: Db) => [
  (await db.select().from(searchSources).where(eq(searchSources.roomId, db.roomId))).length,
  (await db.select().from(searchItems).where(eq(searchItems.roomId, db.roomId))).length,
];

beforeEach(async () => {
  const base = await createBaseTestDb();
  appDb.hrDb = base;
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
  const user = await createUser(a, { login: 'worker', name: 'Worker', password: 'password1' });
  currentUser.value = { ...user, isHost: false, roomId: a.roomId, roomName: 'A' };
  await setSearchSettings(a, { enabled: true, monthlyLimitUsd: 10 });
  revalidatePath.mockClear();
});

afterEach(() => {
  delete appDb.hrDb;
});

describe('pasteAdvertsAction', () => {
  it('takes the form in, says what came of it and refreshes the section', async () => {
    const form = new FormData();
    form.set('text', `${TEXT}\r\n---\r\nкоротко`);
    form.set('sourceTitle', 'Группа');
    form.set('sourceUrl', '');
    form.set('authorName', '');
    form.set(ROOM_FIELD, String(a.roomId));
    expect(await pasteAdvertsAction(form)).toEqual({
      ok: true,
      data: { received: 2, added: 1, repeats: 0, dropped: 1, similar: 0, cut: 0, rescreened: 0 },
    });
    expect(await count(a)).toEqual([1, 1]);
    expect(await count(b)).toEqual([0, 0]);
    expect(revalidatePath).toHaveBeenCalledWith('/search', 'layout');
  });

  it('says how many of the repeats go back to the queue for a new request', async () => {
    await pasteAdvertsAction({ text: TEXT });
    await a.update(searchItems).set({ screenState: 'done' }).where(eq(searchItems.roomId, a.roomId));
    expect(await pasteAdvertsAction({ text: TEXT })).toMatchObject({ ok: true, data: { repeats: 1, rescreened: 0 } });
    await a.insert(searchRequests).values({
      roomId: a.roomId,
      kind: 'other',
      title: 'Flat',
      text: 'Flat',
      brief: { looking: 'flat', author: '', geography: '', languages: '', extract: [] },
      updatedAt: 1,
    });
    expect(await pasteAdvertsAction({ text: TEXT })).toMatchObject({
      ok: true,
      data: { added: 0, repeats: 1, rescreened: 1 },
    });
  });

  it('counts a line break as one character, as the field does: a form sends it as two', async () => {
    const text = `${TEXT}\r\n`.padEnd(PASTE_TEXT_MAX + 1, 'а');
    expect(await pasteAdvertsAction({ text })).toMatchObject({ ok: true, data: { added: 1, cut: 1 } });
  });

  it('names the field of what is wrong and stores nothing', async () => {
    const tooMany = Array.from({ length: MAX_PASTE_ITEMS + 1 }, (_, i) => `${TEXT} номер ${i}`).join('\n---\n');
    expect(await pasteAdvertsAction({ text: ' ' })).toMatchObject({
      ok: false,
      fieldErrors: { text: 'search.errors.pasteEmpty' },
    });
    expect(await pasteAdvertsAction({ text: tooMany })).toMatchObject({
      ok: false,
      fieldErrors: { text: 'search.errors.tooManyItems' },
    });
    expect(await pasteAdvertsAction({ text: TEXT, sourceUrl: 't.me/group' })).toMatchObject({
      ok: false,
      fieldErrors: { sourceUrl: 'search.errors.urlInvalid' },
    });
    expect(await count(a)).toEqual([0, 0]);
  });

  it('refuses when the room has no search', async () => {
    await setSearchSettings(a, { enabled: false, monthlyLimitUsd: 10 });
    expect(await pasteAdvertsAction({ text: TEXT })).toEqual({ ok: false, error: 'search.errors.disabled' });
    expect(await count(a)).toEqual([0, 0]);
  });

  it('refuses a page shown for another room', async () => {
    expect(await pasteAdvertsAction({ text: TEXT, [ROOM_FIELD]: b.roomId })).toEqual({
      ok: false,
      error: 'rooms.errors.switched',
    });
    expect(await count(a)).toEqual([0, 0]);
    expect(await count(b)).toEqual([0, 0]);
  });
});
