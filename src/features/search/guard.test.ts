import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { Db } from '@/db';
import type { SessionUser } from '@/lib/auth';
import type { RoomSession } from '@/lib/room';
import { createTestDb } from '@/test/db';
import { setSearchSettings } from './settings';

const state = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('@/lib/room', () => ({ sessionRoom: async () => state.session, currentRoom: async () => state.session }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: async () => null }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
  unstable_rethrow: () => {},
}));

const { assertSearchEnabled, isSearchEnabled, searchAction, searchRoom } = await import('./guard');

let db: Db;
let session: RoomSession;
const schema = z.object({ count: z.coerce.number().int() });

beforeEach(async () => {
  db = await createTestDb();
  const user: SessionUser = { id: 1, login: 'a', name: 'A', isHost: false, roomId: db.roomId, roomName: 'Room' };
  session = { user, room: { id: db.roomId, name: 'Room' }, db };
  state.session = session;
});

const turnOn = () => setSearchSettings(db, { enabled: true, monthlyLimitUsd: 25 });

describe('isSearchEnabled', () => {
  it('follows the setting of the room', async () => {
    expect(await isSearchEnabled(db)).toBe(false);
    await turnOn();
    expect(await isSearchEnabled(db)).toBe(true);
  });
});

describe('assertSearchEnabled', () => {
  it('refuses in a room without the search', async () => {
    await expect(assertSearchEnabled(db)).rejects.toMatchObject({ name: 'AppError', key: 'search.errors.disabled' });
  });

  it('lets a room with the search through', async () => {
    await turnOn();
    await expect(assertSearchEnabled(db)).resolves.toBeUndefined();
  });
});

describe('searchRoom', () => {
  it('is "not found" when the search is off', async () => {
    await expect(searchRoom()).rejects.toThrow('NOT_FOUND');
  });

  it('gives the room of the session when the search is on', async () => {
    await turnOn();
    expect(await searchRoom()).toBe(session);
  });
});

describe('searchAction', () => {
  it('refuses when the room has no search and does not call fn', async () => {
    const fn = vi.fn();
    expect(await searchAction(schema, fn)({ count: 1 })).toEqual({ ok: false, error: 'search.errors.disabled' });
    expect(fn).not.toHaveBeenCalled();
  });

  it('calls fn with the parsed input, the user and the room database', async () => {
    await turnOn();
    const fn = vi.fn(async () => 'done');
    expect(await searchAction(schema, fn)({ count: '3' })).toEqual({ ok: true, data: 'done' });
    expect(fn).toHaveBeenCalledWith({ count: 3 }, session.user, db);
  });

  it('refuses without a session, as authedAction does', async () => {
    state.session = null;
    const fn = vi.fn();
    expect(await searchAction(schema, fn)({ count: 1 })).toEqual({ ok: false, error: 'common.errors.unauthorized' });
    expect(fn).not.toHaveBeenCalled();
  });
});
