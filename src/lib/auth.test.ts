import { describe, expect, it } from 'vitest';
import { createTestDb } from '@/test/db';
import { eq } from 'drizzle-orm';
import { sessions, users } from '@/db/schema';
import { createUser, deactivateUser, reactivateUser, setPassword } from '@/features/settings/service';
import { authenticate, findSessionUser, hashPassword, insertSession, verifyPassword } from './auth';

describe('passwords', () => {
  it('verifies the right password and rejects a wrong one', async () => {
    const hash = await hashPassword('s3cret pass');
    expect(hash).not.toContain('s3cret');
    expect(await verifyPassword('s3cret pass', hash)).toBe(true);
    expect(await verifyPassword('s3cret pasS', hash)).toBe(false);
  });

  it('salts every hash', async () => {
    expect(await hashPassword('same')).not.toBe(await hashPassword('same'));
  });

  it('rejects a malformed stored hash', async () => {
    expect(await verifyPassword('x', 'garbage')).toBe(false);
  });

  it('rejects a stored key of the wrong length instead of comparing a short key', async () => {
    expect(await verifyPassword('any password', 'scrypt$aa$zz')).toBe(false);
    expect(await verifyPassword('any password', 'scrypt$aa$')).toBe(false);
    const [scheme, salt, key] = (await hashPassword('pw')).split('$');
    expect(await verifyPassword('pw', `${scheme}$${salt}$${key.slice(0, 32)}`)).toBe(false);
  });
});

describe('authenticate', () => {
  it('finds the user by login and password', async () => {
    const db = await createTestDb();
    await createUser(db, { login: 'anna', name: 'Anna', password: 'password1' });

    expect(await authenticate(db, 'anna', 'password1')).toMatchObject({
      login: 'anna',
      name: 'Anna',
      isHost: false,
    });
    expect(await authenticate(db, 'anna', 'wrong')).toBeNull();
    expect(await authenticate(db, 'nobody', 'password1')).toBeNull();
  });
});

describe('sessions and deactivated users', () => {
  it('finds the user of a live session and forgets it after setPassword', async () => {
    const db = await createTestDb();
    const anna = await createUser(db, { login: 'anna', name: 'Anna', password: 'password1' });
    const ion = await createUser(db, { login: 'ion', name: 'Ion', password: 'password1' });
    const annaToken = await insertSession(db, anna.id);
    const ionToken = await insertSession(db, ion.id);
    expect(await findSessionUser(db, annaToken)).toEqual({
      id: anna.id,
      login: 'anna',
      name: 'Anna',
      isHost: false,
      roomId: db.roomId,
      roomName: 'Test room',
    });

    await setPassword(db, anna.id, 'new password');
    expect(await findSessionUser(db, annaToken)).toBeNull();
    expect(await findSessionUser(db, ionToken)).toMatchObject({ login: 'ion' });
    expect(await authenticate(db, 'anna', 'password1')).toBeNull();
    expect(await authenticate(db, 'anna', 'new password')).toMatchObject({ login: 'anna' });
  });

  it('refuses a deactivated user at sign-in and treats an old session as signed out', async () => {
    const db = await createTestDb();
    const anna = await createUser(db, { login: 'anna', name: 'Anna', password: 'password1' });
    const ion = await createUser(db, { login: 'ion', name: 'Ion', password: 'password1' });
    const token = await insertSession(db, ion.id);

    await deactivateUser(db, ion.id, anna.id);
    expect(await authenticate(db, 'ion', 'password1')).toBeNull();
    expect(await findSessionUser(db, token)).toBeNull();

    const [row] = await db.select({ disabledAt: users.disabledAt }).from(users).where(eq(users.id, ion.id));
    expect(row.disabledAt).toEqual(expect.any(Number));
    expect(await db.select().from(sessions).where(eq(sessions.userId, ion.id))).toEqual([]);
    // a session that exists anyway does not sign a deactivated user in
    expect(await findSessionUser(db, await insertSession(db, ion.id))).toBeNull();

    await reactivateUser(db, ion.id);
    expect(await authenticate(db, 'ion', 'password1')).toMatchObject({ login: 'ion' });
  });

  it('does not accept an expired session', async () => {
    const db = await createTestDb();
    const anna = await createUser(db, { login: 'anna', name: 'Anna', password: 'password1' });
    const token = await insertSession(db, anna.id, Date.now() - 1);
    expect(await findSessionUser(db, token)).toBeNull();
  });
});
