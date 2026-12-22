import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BaseDb, Db } from '@/db';
import {
  candidates,
  commissionAccruals,
  employers,
  expenses,
  placements,
  reimbursements,
  users as usersTable,
  vacancies,
} from '@/db/schema';
import { addTestRoom, createBaseTestDb, createTestDb } from '@/test/db';
import { AppError } from '@/lib/action';
import { verifyPassword } from '@/lib/auth';
import { pickPeople } from './people';
import {
  assertRoomUser,
  createFirstUser,
  createUser,
  deactivateUser,
  getBaseCurrency,
  getRates,
  hasUsers,
  listActiveUsers,
  listRoomPeople,
  listUsers,
  reactivateUser,
  requireRate,
  setBaseCurrency,
  setDuties,
  setHostPassword,
  setPassword,
  setRate,
} from './service';

/** Every account of the installation, hosts included, by login. */
async function allLogins(base: BaseDb): Promise<string[]> {
  return (await base.select({ login: usersTable.login }).from(usersTable)).map((u) => u.login).sort();
}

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
  it('creates the first user as a host: in no room and not listed among the room employees', async () => {
    const user = await createFirstUser(db, { login: 'Anna', name: 'Anna', password: 'password1' });
    expect(user).toMatchObject({ login: 'anna', name: 'Anna' });
    expect(await allLogins(db)).toEqual(['anna']);
    const [row] = await db.select({ roomId: usersTable.roomId }).from(usersTable).where(eq(usersTable.id, user.id));
    expect(row.roomId).toBeNull();
    expect(await listUsers(db)).toEqual([]);
  });

  it('refuses once a user exists and leaves exactly one user', async () => {
    await createFirstUser(db, { login: 'anna', name: 'Anna', password: 'password1' });
    await expect(
      createFirstUser(db, { login: 'ion', name: 'Ion', password: 'password2' }),
    ).rejects.toThrow(new AppError('auth.errors.alreadySetUp'));
    expect(await allLogins(db)).toEqual(['anna']);
  });

  it('lets only one of two concurrent first-user requests through', async () => {
    const results = await Promise.allSettled([
      createFirstUser(db, { login: 'anna', name: 'Anna', password: 'password1' }),
      createFirstUser(db, { login: 'ion', name: 'Ion', password: 'password2' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await allLogins(db)).toHaveLength(1);
  });
});

/** Seeds one candidate (and a user to own records); returns their ids. */
async function seedCandidate(db: Db) {
  const user = await createUser(db, { login: 'anna', name: 'Anna', password: 'password1' });
  const [candidate] = await db
    .insert(candidates)
    .values({ roomId: db.roomId, firstName: 'Ram', lastName: 'Thapa', country: 'NP' })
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
      roomId: db.roomId,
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
      roomId: db.roomId,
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
    const [employer] = await db.insert(employers).values({ roomId: db.roomId, name: 'Kaufland' }).returning();
    const [vacancy] = await db
      .insert(vacancies)
      .values({ roomId: db.roomId, employerId: employer.id, title: 'Picker' })
      .returning();
    const [placement] = await db
      .insert(placements)
      .values({
        roomId: db.roomId,
        candidateId,
        vacancyId: vacancy.id,
        salaryMinor: 1_200_000,
        currency: 'MDL',
        commissionBps: 1000,
        agreedAt: '2026-11-24',
      })
      .returning();
    await db.insert(commissionAccruals).values({
      roomId: db.roomId,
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

describe('rooms', () => {
  let base: BaseDb;
  let a: Db;
  let b: Db;
  beforeEach(async () => {
    base = await createBaseTestDb();
    a = await addTestRoom(base, 'A');
    b = await addTestRoom(base, 'B');
  });

  const hashOf = async (id: number) =>
    (await base.select({ hash: usersTable.passwordHash }).from(usersTable).where(eq(usersTable.id, id)))[0].hash;
  const disabledOf = async (id: number) =>
    (await base.select({ at: usersTable.disabledAt }).from(usersTable).where(eq(usersTable.id, id)))[0].at;

  it('keeps rates and the base currency of one room out of another', async () => {
    await setRate(a, 'EUR', 19_500_000);
    await setRate(a, 'USD', 17_800_000);
    expect(await getRates(b)).toEqual({ MDL: 1_000_000, EUR: 0, USD: 0 });
    await expect(requireRate(b, 'EUR')).rejects.toThrow(new AppError('settings.errors.rateNotSet'));

    await setRate(b, 'EUR', 20_000_000);
    expect((await getRates(a)).EUR).toBe(19_500_000);

    // B switches its base: its rates are forgotten, A keeps its base and rates
    await setBaseCurrency(b, 'EUR');
    expect(await getBaseCurrency(b)).toBe('EUR');
    expect(await getBaseCurrency(a)).toBe('MDL');
    expect(await getRates(a)).toEqual({ MDL: 1_000_000, EUR: 19_500_000, USD: 17_800_000 });
    expect(await getRates(b)).toEqual({ MDL: 0, EUR: 1_000_000, USD: 0 });
  });

  it('decides "base amounts exist" per room', async () => {
    const { userId, candidateId } = await seedCandidate(a);
    await a.insert(expenses).values({
      roomId: a.roomId,
      candidateId,
      category: 'flight',
      date: '2026-11-24',
      createdByUserId: userId,
      ...money,
    });
    await expect(setBaseCurrency(a, 'EUR')).rejects.toThrow(new AppError('settings.errors.baseCurrencyInUse'));
    await setBaseCurrency(b, 'EUR');
    expect(await getBaseCurrency(b)).toBe('EUR');
    expect(await getBaseCurrency(a)).toBe('MDL');
  });

  it('lists only the employees of its own room and never a host', async () => {
    await createFirstUser(base, { login: 'host', name: 'Host', password: 'password1' });
    await createUser(a, { login: 'anna', name: 'Anna', password: 'password1' });
    await createUser(b, { login: 'ion', name: 'Ion', password: 'password1' });
    expect((await listUsers(a)).map((u) => u.login)).toEqual(['anna']);
    expect((await listUsers(b)).map((u) => u.login)).toEqual(['ion']);
    // Who may be named in a room's records: its own employees and the hosts, nobody from another room.
    expect((await listActiveUsers(a)).map((u) => u.login)).toEqual(['anna', 'host']);
    expect((await listRoomPeople(b)).map((u) => u.login)).toEqual(['host', 'ion']);
  });

  it('keeps a deactivated person among the room people, for names and chosen values, but not among the active', async () => {
    await createFirstUser(base, { login: 'host', name: 'Host', password: 'password1' });
    const host = (await listRoomPeople(a))[0];
    const anna = await createUser(a, { login: 'anna', name: 'Anna', password: 'password1' });
    await createUser(a, { login: 'vera', name: 'Vera', password: 'password1' });
    await deactivateUser(a, anna.id, host.id);
    expect((await listRoomPeople(a)).map((u) => u.login)).toEqual(['anna', 'host', 'vera']);
    expect((await listActiveUsers(a)).map((u) => u.login)).toEqual(['host', 'vera']);
  });

  it('creates an employee in its own room; a login is unique across rooms and hosts', async () => {
    await createFirstUser(base, { login: 'host', name: 'Host', password: 'password1' });
    const anna = await createUser(a, { login: 'anna', name: 'Anna', password: 'password1' });
    const [row] = await base.select({ roomId: usersTable.roomId }).from(usersTable).where(eq(usersTable.id, anna.id));
    expect(row.roomId).toBe(a.roomId);
    await expect(createUser(b, { login: 'Anna', name: 'Other', password: 'password1' })).rejects.toThrow(
      new AppError('settings.errors.loginTaken', 'login'),
    );
    await expect(createUser(b, { login: 'host', name: 'Other', password: 'password1' })).rejects.toThrow(
      new AppError('settings.errors.loginTaken', 'login'),
    );
    expect(await listUsers(b)).toEqual([]);
  });

  it('refuses changing the password, deactivating or reactivating somebody of another room or a host', async () => {
    const host = await createFirstUser(base, { login: 'host', name: 'Host', password: 'password1' });
    const anna = await createUser(a, { login: 'anna', name: 'Anna', password: 'password1' });
    const vera = await createUser(a, { login: 'vera', name: 'Vera', password: 'password1' });
    const ion = await createUser(b, { login: 'ion', name: 'Ion', password: 'password1' });
    const oleg = await createUser(b, { login: 'oleg', name: 'Oleg', password: 'password1' });
    await deactivateUser(a, vera.id, anna.id);
    const before = { anna: await hashOf(anna.id), host: await hashOf(host.id), veraDisabled: await disabledOf(vera.id) };
    const notFound = new AppError('settings.errors.userNotFound');

    for (const target of [anna.id, host.id]) {
      await expect(setPassword(b, target, 'password2')).rejects.toThrow(notFound);
    }
    // the acting user is an employee of B (or the host working in B)
    await expect(deactivateUser(b, anna.id, ion.id)).rejects.toThrow(notFound);
    await expect(deactivateUser(b, host.id, ion.id)).rejects.toThrow(notFound);
    await expect(deactivateUser(b, anna.id, host.id)).rejects.toThrow(notFound);
    await expect(reactivateUser(b, vera.id)).rejects.toThrow(notFound);
    await expect(reactivateUser(b, host.id)).rejects.toThrow(notFound);

    expect(await hashOf(anna.id)).toBe(before.anna);
    expect(await hashOf(host.id)).toBe(before.host);
    expect(await disabledOf(anna.id)).toBeNull();
    expect(await disabledOf(host.id)).toBeNull();
    expect(await disabledOf(vera.id)).toBe(before.veraDisabled);
    expect((await listUsers(a)).filter((u) => u.disabledAt === null).map((u) => u.login)).toEqual(['anna']);

    // the same calls work in the right room; a host may act there
    await setPassword(b, ion.id, 'password2');
    expect(await verifyPassword('password2', await hashOf(ion.id))).toBe(true);
    await deactivateUser(b, oleg.id, host.id);
    expect((await listActiveUsers(b)).map((u) => u.login)).toEqual(['host', 'ion']);
    await reactivateUser(b, oleg.id);
    expect((await listActiveUsers(b)).map((u) => u.login)).toEqual(['host', 'ion', 'oleg']);
  });

  it('assertRoomUser accepts an employee of the room and a host, refuses one of another room', async () => {
    const host = await createFirstUser(base, { login: 'host', name: 'Host', password: 'password1' });
    const anna = await createUser(a, { login: 'anna', name: 'Anna', password: 'password1' });
    const ion = await createUser(b, { login: 'ion', name: 'Ion', password: 'password1' });
    await assertRoomUser(a, anna.id);
    await assertRoomUser(a, host.id);
    await assertRoomUser(b, host.id);
    await expect(assertRoomUser(a, ion.id)).rejects.toThrow(new AppError('settings.errors.userNotFound'));
    await expect(assertRoomUser(b, anna.id)).rejects.toThrow(new AppError('settings.errors.userNotFound'));
    await expect(assertRoomUser(a, 999)).rejects.toThrow(new AppError('settings.errors.userNotFound'));
  });

  it('setHostPassword changes the password of a host only', async () => {
    const host = await createFirstUser(base, { login: 'host', name: 'Host', password: 'password1' });
    const anna = await createUser(a, { login: 'anna', name: 'Anna', password: 'password1' });
    const annaHash = await hashOf(anna.id);

    await expect(setHostPassword(base, anna.id, 'password2')).rejects.toThrow(new AppError('settings.errors.userNotFound'));
    await expect(setHostPassword(base, 999, 'password2')).rejects.toThrow(new AppError('settings.errors.userNotFound'));
    expect(await hashOf(anna.id)).toBe(annaHash);

    await expect(setHostPassword(base, host.id, 'short')).rejects.toThrow(
      new AppError('auth.errors.passwordTooShort', 'password'),
    );
    await setHostPassword(base, host.id, 'password2');
    expect(await verifyPassword('password2', await hashOf(host.id))).toBe(true);
    expect(await verifyPassword('password1', await hashOf(host.id))).toBe(false);
  });
});

describe('duties', () => {
  it('offers everybody until duties are set, then only people with the duty plus those already chosen', async () => {
    const a = await createUser(db, { login: 'a', name: 'A', password: 'password1' });
    const b = await createUser(db, { login: 'b', name: 'B', password: 'password1' });
    const names = async (keep: number[] = []) => pickPeople(await listRoomPeople(db), 'isRecruiter', keep).map((p) => p.name);
    expect(await names()).toEqual(['A', 'B']);

    await setDuties(db, a.id, { isSales: false, isRecruiter: true });
    expect(await names()).toEqual(['A']);
    expect(await names([b.id])).toEqual(['A', 'B']);
    expect(pickPeople(await listRoomPeople(db), 'isSales').map((p) => p.name)).toEqual(['A', 'B']);
  });

  it("does not touch another room's employee", async () => {
    const a = await createUser(db, { login: 'a', name: 'A', password: 'password1' });
    const otherRoom = await addTestRoom(db);
    await expect(setDuties(otherRoom, a.id, { isSales: true, isRecruiter: true })).rejects.toThrow(AppError);
    expect((await listUsers(db))[0]).toMatchObject({ isSales: false, isRecruiter: false });
  });
});
