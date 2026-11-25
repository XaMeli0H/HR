import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import {
  candidates,
  commissionAccruals,
  employers,
  expenses,
  placements,
  reimbursements,
  vacancies,
} from '@/db/schema';
import { createTestDb } from '@/test/db';
import { AppError } from '@/lib/action';
import {
  createFirstUser,
  createUser,
  deactivateUser,
  getBaseCurrency,
  getRates,
  hasUsers,
  listActiveUsers,
  listUsers,
  reactivateUser,
  requireRate,
  setBaseCurrency,
  setPassword,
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

describe('createFirstUser', () => {
  it('creates the first user', async () => {
    const user = await createFirstUser(db, { login: 'Anna', name: 'Anna', password: 'password1' });
    expect(user).toMatchObject({ login: 'anna', name: 'Anna' });
    expect(await listUsers(db)).toHaveLength(1);
  });

  it('refuses once a user exists and leaves exactly one user', async () => {
    await createFirstUser(db, { login: 'anna', name: 'Anna', password: 'password1' });
    await expect(
      createFirstUser(db, { login: 'ion', name: 'Ion', password: 'password2' }),
    ).rejects.toThrow(new AppError('auth.errors.alreadySetUp'));
    expect((await listUsers(db)).map((u) => u.login)).toEqual(['anna']);
  });

  it('lets only one of two concurrent first-user requests through', async () => {
    const results = await Promise.allSettled([
      createFirstUser(db, { login: 'anna', name: 'Anna', password: 'password1' }),
      createFirstUser(db, { login: 'ion', name: 'Ion', password: 'password2' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await listUsers(db)).toHaveLength(1);
  });
});

/** Seeds one candidate (and a user to own records); returns their ids. */
async function seedCandidate(db: Db) {
  const user = await createUser(db, { login: 'anna', name: 'Anna', password: 'password1' });
  const [candidate] = await db
    .insert(candidates)
    .values({ firstName: 'Ram', lastName: 'Thapa', country: 'NP' })
    .returning();
  return { userId: user.id, candidateId: candidate.id };
}

const money = { amountMinor: 1000, currency: 'MDL' as const, baseAmountMinor: 1000 };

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

  it('refuses a rate above 1 000 000, accepts exactly that', async () => {
    await expect(setRate(db, 'EUR', 1_000_000_000_001)).rejects.toThrow(new AppError('settings.errors.rateInvalid', 'rate'));
    await setRate(db, 'EUR', 1_000_000_000_000);
    expect((await getRates(db)).EUR).toBe(1_000_000_000_000);
  });

  it('refuses to change the base currency once expenses exist', async () => {
    const { userId, candidateId } = await seedCandidate(db);
    await db.insert(expenses).values({
      candidateId,
      category: 'flight',
      date: '2026-11-24',
      createdByUserId: userId,
      ...money,
    });
    await expect(setBaseCurrency(db, 'EUR')).rejects.toThrow(
      new AppError('settings.errors.baseCurrencyInUse'),
    );
    expect(await getBaseCurrency(db)).toBe('MDL');
  });

  it('refuses to change the base currency once reimbursements exist', async () => {
    const { userId, candidateId } = await seedCandidate(db);
    await db.insert(reimbursements).values({
      candidateId,
      payer: 'worker',
      date: '2026-11-24',
      createdByUserId: userId,
      ...money,
    });
    await expect(setBaseCurrency(db, 'EUR')).rejects.toThrow(AppError);
    expect(await getBaseCurrency(db)).toBe('MDL');
  });

  it('refuses to change the base currency once commission accruals exist', async () => {
    const { candidateId } = await seedCandidate(db);
    const [employer] = await db.insert(employers).values({ name: 'Kaufland' }).returning();
    const [vacancy] = await db
      .insert(vacancies)
      .values({ employerId: employer.id, title: 'Picker' })
      .returning();
    const [placement] = await db
      .insert(placements)
      .values({
        candidateId,
        vacancyId: vacancy.id,
        salaryMinor: 1_200_000,
        currency: 'MDL',
        commissionBps: 1000,
        agreedAt: '2026-11-24',
      })
      .returning();
    await db.insert(commissionAccruals).values({
      placementId: placement.id,
      period: '2026-11',
      baseMinor: 1_200_000,
      commissionBps: 1000,
      amountMinor: 120_000,
      currency: 'MDL',
      baseAmountMinor: 120_000,
    });
    await expect(setBaseCurrency(db, 'EUR')).rejects.toThrow(AppError);
    expect(await getBaseCurrency(db)).toBe('MDL');
  });

  it('changes the base currency and forgets rates that referred to the old base', async () => {
    await setRate(db, 'EUR', 19_500_000);
    await setBaseCurrency(db, 'EUR');
    expect(await getBaseCurrency(db)).toBe('EUR');
    expect(await getRates(db)).toEqual({ MDL: 0, EUR: 1_000_000, USD: 0 });
  });
});

describe('requireRate', () => {
  it('returns the rate, 1 000 000 for the base currency', async () => {
    await setRate(db, 'EUR', 19_500_000);
    expect(await requireRate(db, 'EUR')).toBe(19_500_000);
    expect(await requireRate(db, 'MDL')).toBe(1_000_000);
  });

  it('refuses a currency whose rate was never set', async () => {
    await expect(requireRate(db, 'USD')).rejects.toThrow(new AppError('settings.errors.rateNotSet'));
  });
});

describe('passwords and deactivation', () => {
  it('sets a password with the creation rules', async () => {
    const anna = await createUser(db, { login: 'anna', name: 'Anna', password: 'password1' });
    await expect(setPassword(db, anna.id, 'short')).rejects.toThrow(
      new AppError('auth.errors.passwordTooShort', 'password'),
    );
    await expect(setPassword(db, 999, 'password2')).rejects.toThrow(new AppError('settings.errors.userNotFound'));
    await setPassword(db, anna.id, 'password2');
  });

  it('deactivates and reactivates a user; the list shows who is deactivated', async () => {
    const anna = await createUser(db, { login: 'anna', name: 'Anna', password: 'password1' });
    const ion = await createUser(db, { login: 'ion', name: 'Ion', password: 'password1' });
    await deactivateUser(db, ion.id, anna.id);
    expect((await listUsers(db)).map((u) => [u.login, u.disabledAt !== null])).toEqual([
      ['anna', false],
      ['ion', true],
    ]);
    expect((await listActiveUsers(db)).map((u) => u.login)).toEqual(['anna']);
    await expect(deactivateUser(db, ion.id, anna.id)).rejects.toThrow(
      new AppError('settings.errors.alreadyDeactivated'),
    );
    await reactivateUser(db, ion.id);
    expect((await listActiveUsers(db)).map((u) => u.login)).toEqual(['anna', 'ion']);
  });

  it('refuses deactivating yourself, by a deactivated actor, and the last active user', async () => {
    const anna = await createUser(db, { login: 'anna', name: 'Anna', password: 'password1' });
    const ion = await createUser(db, { login: 'ion', name: 'Ion', password: 'password1' });
    const vera = await createUser(db, { login: 'vera', name: 'Vera', password: 'password1' });
    await expect(deactivateUser(db, anna.id, anna.id)).rejects.toThrow(
      new AppError('settings.errors.deactivateSelf'),
    );
    await deactivateUser(db, ion.id, anna.id);
    // ion is deactivated (say, in another tab at the same moment): his own request must not go through
    await expect(deactivateUser(db, vera.id, ion.id)).rejects.toThrow(new AppError('common.errors.unauthorized'));
    await deactivateUser(db, vera.id, anna.id);
    expect((await listActiveUsers(db)).map((u) => u.login)).toEqual(['anna']);
    await expect(deactivateUser(db, anna.id, vera.id)).rejects.toThrow(new AppError('common.errors.unauthorized'));
    await expect(deactivateUser(db, 999, anna.id)).rejects.toThrow(new AppError('settings.errors.userNotFound'));
    expect((await listActiveUsers(db)).map((u) => u.login)).toEqual(['anna']);
  });

  it('leaves at least one active user when two people deactivate each other at once', async () => {
    const anna = await createUser(db, { login: 'anna', name: 'Anna', password: 'password1' });
    const ion = await createUser(db, { login: 'ion', name: 'Ion', password: 'password1' });
    const results = await Promise.allSettled([deactivateUser(db, ion.id, anna.id), deactivateUser(db, anna.id, ion.id)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await listActiveUsers(db)).toHaveLength(1);
  });

  it('refuses deactivating someone who is already deactivated', async () => {
    const anna = await createUser(db, { login: 'anna', name: 'Anna', password: 'password1' });
    const ion = await createUser(db, { login: 'ion', name: 'Ion', password: 'password1' });
    await deactivateUser(db, ion.id, anna.id);
    await expect(deactivateUser(db, ion.id, anna.id)).rejects.toThrow(new AppError('settings.errors.alreadyDeactivated'));
  });
});
