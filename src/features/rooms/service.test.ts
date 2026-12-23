import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { count, eq, getTableColumns, is, isNull } from 'drizzle-orm';
import { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inRoom, type BaseDb } from '@/db';
import * as schema from '@/db/schema';
import { rooms, sessions, users } from '@/db/schema';
import { loadDemo } from '@/db/seed';
import { listCandidates } from '@/features/candidates/service';
import { createFirstUser, createUser, listUsers } from '@/features/settings/service';
import { AppError } from '@/lib/action';
import { findSessionUser, insertSession, setSessionRoom } from '@/lib/auth';
import { createBaseTestDb } from '@/test/db';
import { ROOM_NAME_MAX_LENGTH } from './limits';
import { createRoom, deleteRoom, getRoom, isRoomEmpty, listHosts, listRooms, renameRoom, ROOM_TABLES } from './service';

let dir: string;
let base: BaseDb;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'hr-rooms-'));
  process.env.HR_UPLOAD_DIR = dir;
  base = await createBaseTestDb();
});

afterEach(async () => {
  delete process.env.HR_UPLOAD_DIR;
  await rm(dir, { recursive: true, force: true });
});

const rows = async (table: (typeof ROOM_TABLES)[number], roomId: number) =>
  (await base.select({ n: count() }).from(table).where(eq(table.roomId, roomId)))[0].n;

describe('ROOM_TABLES', () => {
  it('lists every table of room data in the schema (deleting a room goes through this list)', () => {
    const withRoom = (Object.values(schema) as unknown[]).filter(
      (value): value is SQLiteTable => is(value, SQLiteTable) && 'roomId' in getTableColumns(value),
    );
    // Accounts and sessions carry a room too, but are not room data: deleteRoom handles them itself.
    const expected = withRoom.filter((table) => table !== users && table !== sessions);
    expect(new Set(ROOM_TABLES)).toEqual(new Set(expected));
    expect(ROOM_TABLES).toHaveLength(expected.length);
  });
});

describe('rooms', () => {
  it('creates rooms with clean, unique names', async () => {
    const room = await createRoom(base, '  Рабочая   комната ');
    expect(room).toMatchObject({ name: 'Рабочая комната', demo: null });
    expect(await getRoom(base, room.id)).toEqual(room);

    await expect(createRoom(base, '   ')).rejects.toEqual(new AppError('common.errors.required', 'name'));
    await expect(createRoom(base, 'x'.repeat(ROOM_NAME_MAX_LENGTH + 1))).rejects.toEqual(new AppError('common.errors.invalid', 'name'));
    // The same name in another case, in any alphabet.
    await expect(createRoom(base, 'РАБОЧАЯ комната')).rejects.toEqual(new AppError('rooms.errors.nameTaken', 'name'));
    expect(await listRooms(base)).toHaveLength(1);
  });

  it('renames a room, but not into the name of another', async () => {
    const a = await createRoom(base, 'A');
    const b = await createRoom(base, 'B');
    expect(await renameRoom(base, a.id, ' Alpha ')).toMatchObject({ id: a.id, name: 'Alpha' });
    // Its own name again (another case) is fine.
    expect(await renameRoom(base, a.id, 'ALPHA')).toMatchObject({ name: 'ALPHA' });
    await expect(renameRoom(base, b.id, 'alpha')).rejects.toEqual(new AppError('rooms.errors.nameTaken', 'name'));
    await expect(renameRoom(base, 999, 'C')).rejects.toEqual(new AppError('rooms.errors.notFound'));
    expect((await getRoom(base, b.id))?.name).toBe('B');
  });

  it('lists rooms with their own counts', async () => {
    const host = await createFirstUser(base, { login: 'host', name: 'Host', password: 'password1' });
    const demo = await createRoom(base, 'Demo');
    const empty = await createRoom(base, 'Empty');
    expect(await isRoomEmpty(inRoom(base, demo.id))).toBe(true);
    expect(await loadDemo(base, demo.id, host.id)).toBe('loaded');
    await createUser(inRoom(base, empty.id), { login: 'anna', name: 'Anna', password: 'password1' });

    const list = await listRooms(base);
    expect(list.map((r) => [r.name, r.demo, r.candidates, r.employees])).toEqual([
      ['Demo', 'done', 10, 0],
      ['Empty', null, 0, 1],
    ]);
    expect(await isRoomEmpty(inRoom(base, demo.id))).toBe(false);
    // An employee is not data: demo data can still be loaded into a room that has staff only.
    expect(await isRoomEmpty(inRoom(base, empty.id))).toBe(true);
    expect(await loadDemo(base, demo.id, host.id)).toBe('notEmpty');
    expect(await loadDemo(base, 999, host.id)).toBe('notFound');
  });

  it('loads the demo once when two loads into the same room start together', async () => {
    const host = await createFirstUser(base, { login: 'host', name: 'Host', password: 'password1' });
    const room = await createRoom(base, 'Demo');
    const results = await Promise.all([loadDemo(base, room.id, host.id), loadDemo(base, room.id, host.id)]);
    expect(results.sort()).toEqual(['loaded', 'notEmpty']);
    expect(await listCandidates(inRoom(base, room.id), { status: undefined })).toHaveLength(10);
    expect((await getRoom(base, room.id))?.demo).toBe('done');
  });

  it('deletes a room with everything in it and nothing of another room', async () => {
    const host = await createFirstUser(base, { login: 'host', name: 'Host', password: 'password1' });
    const a = await createRoom(base, 'A');
    const b = await createRoom(base, 'B');
    await loadDemo(base, a.id, host.id);
    await loadDemo(base, b.id, host.id);
    const anna = await createUser(inRoom(base, a.id), { login: 'anna', name: 'Anna', password: 'password1' });
    const ion = await createUser(inRoom(base, b.id), { login: 'ion', name: 'Ion', password: 'password1' });
    // The demo has no shared vacancies: give each room one with an extra recruiter.
    for (const [room, person] of [[a, anna], [b, ion]] as const) {
      const [vacancy] = await base.select({ id: schema.vacancies.id }).from(schema.vacancies).where(eq(schema.vacancies.roomId, room.id)).limit(1);
      await base.insert(schema.vacancyRecruiters).values({ roomId: room.id, vacancyId: vacancy.id, userId: person.id });
    }
    const annaToken = await insertSession(base, anna.id);
    const ionToken = await insertSession(base, ion.id);
    const hostToken = await insertSession(base, host.id);
    expect(await setSessionRoom(base, hostToken, a.id)).toBe(true);

    const before = await Promise.all(ROOM_TABLES.map((table) => rows(table, b.id)));
    expect(before.some((n) => n > 0)).toBe(true);
    for (const table of ROOM_TABLES) {
      // Every table really has rows of A to delete (rates and settings included: the demo sets rates).
      if (table !== schema.roomSettings) expect(await rows(table, a.id), String(table)).toBeGreaterThan(0);
    }
    const filesBefore = (await readdir(dir, { recursive: true })).filter((f) => f.includes('.'));
    expect(filesBefore.length).toBeGreaterThan(0);

    await deleteRoom(base, a.id);

    expect(await getRoom(base, a.id)).toBeNull();
    for (const table of ROOM_TABLES) expect(await rows(table, a.id), String(table)).toBe(0);
    expect(await Promise.all(ROOM_TABLES.map((table) => rows(table, b.id)))).toEqual(before);
    expect(await listCandidates(inRoom(base, b.id))).toHaveLength(10);

    // A's employee is gone with their session; B's employee and the host stay.
    expect(await base.select({ login: users.login }).from(users).where(eq(users.roomId, a.id))).toEqual([]);
    expect(await findSessionUser(base, annaToken)).toBeNull();
    expect(await findSessionUser(base, ionToken)).toMatchObject({ login: 'ion', roomId: b.id });
    expect((await listUsers(inRoom(base, b.id))).map((u) => u.login)).toEqual(['ion']);
    expect(await base.select({ login: users.login }).from(users).where(isNull(users.roomId))).toEqual([{ login: 'host' }]);
    // The host was working in A: back to the rooms page, still signed in.
    expect(await findSessionUser(base, hostToken)).toMatchObject({ login: 'host', isHost: true, roomId: null });

    // The stored files of A are removed; B's are still there (the demo stores as many in each room).
    const filesAfter = (await readdir(dir, { recursive: true })).filter((f) => f.includes('.'));
    expect(filesAfter.length).toBe(filesBefore.length / 2);

    await expect(deleteRoom(base, a.id)).rejects.toEqual(new AppError('rooms.errors.notFound'));
    expect(await base.select({ id: rooms.id }).from(rooms)).toEqual([{ id: b.id }]);
  });
});

describe('hosts', () => {
  it('adds another host with the same rights, never into a room, and a login stays unique', async () => {
    const { createHost } = await import('@/features/settings/service');
    const first = await createFirstUser(base, { login: 'ruslan', name: 'Руслан', password: 'password1' });
    const room = await createRoom(base, 'A');
    await createUser(inRoom(base, room.id), { login: 'anna', name: 'Anna', password: 'password1' });

    const second = await createHost(base, { login: ' Owner ', name: 'Собственник', password: 'password2' });
    expect(second.login).toBe('owner');
    const token = await insertSession(base, second.id);
    expect(await findSessionUser(base, token)).toMatchObject({ isHost: true, roomId: null });
    expect(await setSessionRoom(base, token, room.id)).toBe(true);
    // Not an employee of any room.
    expect(await listUsers(inRoom(base, room.id))).toHaveLength(1);
    expect((await listHosts(base)).map((h) => h.login).sort()).toEqual(['owner', 'ruslan']);

    await expect(createHost(base, { login: 'anna', name: 'X', password: 'password3' })).rejects.toEqual(new AppError('settings.errors.loginTaken', 'login'));
    await expect(createHost(base, { login: 'x', name: 'X', password: 'short' })).rejects.toThrow();
    expect(first.id).not.toBe(second.id);
  });
});
