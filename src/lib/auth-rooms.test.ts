import { describe, expect, it } from 'vitest';
import { inRoom } from '@/db';
import { createRoom, deleteRoom } from '@/features/rooms/service';
import { createFirstUser, createUser } from '@/features/settings/service';
import { createBaseTestDb } from '@/test/db';
import { authenticate, findSessionUser, insertSession, setSessionRoom } from './auth';

describe('rooms: who works where', () => {
  it('a host is above the rooms and enters the one they choose', async () => {
    const base = await createBaseTestDb();
    const host = await createFirstUser(base, { login: 'host', name: 'Host', password: 'password1' });
    const a = await createRoom(base, 'A');
    const b = await createRoom(base, 'B');

    expect(await authenticate(base, 'host', 'password1')).toMatchObject({ login: 'host', isHost: true });
    const token = await insertSession(base, host.id);
    expect(await findSessionUser(base, token)).toEqual({ id: host.id, login: 'host', name: 'Host', isHost: true, roomId: null, roomName: null });

    expect(await setSessionRoom(base, token, a.id)).toBe(true);
    expect(await findSessionUser(base, token)).toMatchObject({ isHost: true, roomId: a.id, roomName: 'A' });
    expect(await setSessionRoom(base, token, b.id)).toBe(true);
    expect(await findSessionUser(base, token)).toMatchObject({ roomId: b.id, roomName: 'B' });

    // A room that does not exist: refused, the session stays where it was.
    expect(await setSessionRoom(base, token, 999)).toBe(false);
    expect(await findSessionUser(base, token)).toMatchObject({ roomId: b.id });

    expect(await setSessionRoom(base, token, null)).toBe(true);
    expect(await findSessionUser(base, token)).toMatchObject({ roomId: null, roomName: null });

    // Another session of the same host is not moved along.
    const other = await insertSession(base, host.id);
    await setSessionRoom(base, token, a.id);
    expect(await findSessionUser(base, other)).toMatchObject({ roomId: null });
    expect(await setSessionRoom(base, 'no such token', a.id)).toBe(false);
  });

  it('an employee works only in their own room and cannot move', async () => {
    const base = await createBaseTestDb();
    await createFirstUser(base, { login: 'host', name: 'Host', password: 'password1' });
    const a = await createRoom(base, 'A');
    const b = await createRoom(base, 'B');
    const anna = await createUser(inRoom(base, a.id), { login: 'anna', name: 'Anna', password: 'password1' });

    expect(await authenticate(base, 'anna', 'password1')).toMatchObject({ login: 'anna', isHost: false });
    const token = await insertSession(base, anna.id);
    expect(await findSessionUser(base, token)).toEqual({ id: anna.id, login: 'anna', name: 'Anna', isHost: false, roomId: a.id, roomName: 'A' });

    expect(await setSessionRoom(base, token, b.id)).toBe(false);
    expect(await setSessionRoom(base, token, null)).toBe(false);
    expect(await findSessionUser(base, token)).toMatchObject({ roomId: a.id, roomName: 'A' });
  });

  it('after a room is deleted its employees cannot sign in, and a host is simply out of it', async () => {
    const base = await createBaseTestDb();
    const host = await createFirstUser(base, { login: 'host', name: 'Host', password: 'password1' });
    const a = await createRoom(base, 'A');
    const anna = await createUser(inRoom(base, a.id), { login: 'anna', name: 'Anna', password: 'password1' });
    const annaToken = await insertSession(base, anna.id);
    const hostToken = await insertSession(base, host.id);
    await setSessionRoom(base, hostToken, a.id);

    await deleteRoom(base, a.id);

    expect(await findSessionUser(base, annaToken)).toBeNull();
    expect(await authenticate(base, 'anna', 'password1')).toBeNull();
    expect(await findSessionUser(base, hostToken)).toMatchObject({ isHost: true, roomId: null });
    expect(await authenticate(base, 'host', 'password1')).toMatchObject({ isHost: true });
  });
});
