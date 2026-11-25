import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { createTestDb } from '@/test/db';
import { AppError } from '@/lib/action';
import {
  createUser,
  getBaseCurrency,
  getRates,
  hasUsers,
  listUsers,
  setBaseCurrency,
  setRate,
} from './service';

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
});

describe('users', () => {
  it('creates users and lists them by name without password hashes', async () => {
    expect(await hasUsers(db)).toBe(false);
    await createUser(db, { login: ' Ion ', name: 'Ion Popescu', password: 'password1' });
    await createUser(db, { login: 'anna', name: 'Anna', password: 'password2' });

    expect(await hasUsers(db)).toBe(true);
    const users = await listUsers(db);
    expect(users.map((u) => [u.login, u.name])).toEqual([
      ['anna', 'Anna'],
      ['ion', 'Ion Popescu'],
    ]);
    expect(users[0]).not.toHaveProperty('passwordHash');
  });

  it('refuses a login that is already taken', async () => {
    await createUser(db, { login: 'anna', name: 'Anna', password: 'password1' });
    await expect(
      createUser(db, { login: 'ANNA', name: 'Other', password: 'password1' }),
    ).rejects.toThrow(new AppError('settings.errors.loginTaken', 'login'));
  });
});

describe('currencies', () => {
  it('defaults to MDL with only the base rate set', async () => {
    expect(await getBaseCurrency(db)).toBe('MDL');
    expect(await getRates(db)).toEqual({ MDL: 1_000_000, EUR: 0, USD: 0 });
  });

  it('stores rates to the base currency', async () => {
    await setRate(db, 'EUR', 19_500_000);
    await setRate(db, 'EUR', 19_600_000);
    await setRate(db, 'USD', 17_800_000);
    expect(await getRates(db)).toEqual({ MDL: 1_000_000, EUR: 19_600_000, USD: 17_800_000 });
  });

  it('keeps the base currency rate at 1 and refuses non-positive rates', async () => {
    await expect(setRate(db, 'MDL', 2_000_000)).rejects.toThrow(AppError);
    await expect(setRate(db, 'EUR', 0)).rejects.toThrow(AppError);
  });

  it('changes the base currency and forgets rates that referred to the old base', async () => {
    await setRate(db, 'EUR', 19_500_000);
    await setBaseCurrency(db, 'EUR');
    expect(await getBaseCurrency(db)).toBe('EUR');
    expect(await getRates(db)).toEqual({ MDL: 0, EUR: 1_000_000, USD: 0 });
  });
});
