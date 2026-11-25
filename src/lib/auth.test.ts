import { describe, expect, it } from 'vitest';
import { createTestDb } from '@/test/db';
import { createUser } from '@/features/settings/service';
import { authenticate, hashPassword, verifyPassword } from './auth';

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

    expect(await authenticate(db, 'anna', 'password1')).toMatchObject({ login: 'anna', name: 'Anna' });
    expect(await authenticate(db, 'anna', 'wrong')).toBeNull();
    expect(await authenticate(db, 'nobody', 'password1')).toBeNull();
  });
});
