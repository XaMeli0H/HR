import { and, asc, eq, exists, isNull, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import type { BaseDb, Db } from '@/db';
import { candidates, commissionAccruals, expenses, reimbursements, passwordLinks, roomRates, roomSettings, sessions, users, vacancies, vacancyRecruiters } from '@/db/schema';
import { AppError } from '@/lib/action';
import type { Duty } from './people';
import { hashPassword, normalizeLogin, userColumns, type User } from '@/lib/auth';
import { forgetSignInAttempts } from '@/lib/sign-in';
import { CURRENCIES, isRateInRange, type Currency } from '@/lib/money';

const BASE_CURRENCY_KEY = 'baseCurrency';
const DEFAULT_BASE_CURRENCY: Currency = 'MDL';
export const BASE_RATE_MICRO = 1_000_000;

export async function getBaseCurrency(db: Db): Promise<Currency> {
  const [row] = await db
    .select()
    .from(roomSettings)
    .where(and(eq(roomSettings.roomId, db.roomId), eq(roomSettings.key, BASE_CURRENCY_KEY)));
  const value = row?.value as Currency | undefined;
  return value && CURRENCIES.includes(value) ? value : DEFAULT_BASE_CURRENCY;
}

const STALE_DAYS_KEY = 'staleDays';
export const DEFAULT_STALE_DAYS = 14;
export const MAX_STALE_DAYS = 365;

/** After how many days on one stage an active candidate counts as stuck (default 14). */
export async function getStaleDays(db: Db): Promise<number> {
  const [row] = await db
    .select()
    .from(roomSettings)
    .where(and(eq(roomSettings.roomId, db.roomId), eq(roomSettings.key, STALE_DAYS_KEY)));
  const n = Number(row?.value);
  return Number.isInteger(n) && n >= 1 && n <= MAX_STALE_DAYS ? n : DEFAULT_STALE_DAYS;
}

export async function setStaleDays(db: Db, days: number): Promise<void> {
  if (!Number.isInteger(days) || days < 1 || days > MAX_STALE_DAYS) {
    throw new AppError('settings.errors.staleDaysInvalid', 'days');
  }
  await db
    .insert(roomSettings)
    .values({ roomId: db.roomId, key: STALE_DAYS_KEY, value: String(days) })
    .onConflictDoUpdate({ target: [roomSettings.roomId, roomSettings.key], set: { value: String(days) } });
}

/**
 * Rates to the base currency × 1 000 000. The base currency is always
 * 1 000 000; a rate that was never entered is 0 (not set).
 */
export async function getRates(db: Db): Promise<Record<Currency, number>> {
  const base = await getBaseCurrency(db);
  const rows = await db.select().from(roomRates).where(eq(roomRates.roomId, db.roomId));
  const rates = Object.fromEntries(CURRENCIES.map((c) => [c, 0])) as Record<Currency, number>;
  for (const row of rows) rates[row.currency] = row.rateMicro;
  rates[base] = BASE_RATE_MICRO;
  return rates;
}

/** The rate of `currency` to the base; refuses a rate that was never entered. */
export async function requireRate(db: Db, currency: Currency): Promise<number> {
  const rate = (await getRates(db))[currency];
  if (!rate) throw new AppError('settings.errors.rateNotSet');
  return rate;
}

export async function setRate(db: Db, currency: Currency, rateMicro: number): Promise<void> {
  if (currency === (await getBaseCurrency(db))) throw new AppError('settings.errors.baseRate');
  if (!isRateInRange(rateMicro)) throw new AppError('settings.errors.rateInvalid', 'rate');
  await db
    .insert(roomRates)
    .values({ roomId: db.roomId, currency, rateMicro })
    .onConflictDoUpdate({ target: [roomRates.roomId, roomRates.currency], set: { rateMicro } });
}

/** True once any amount of this room has been converted to the base currency and stored. */
async function hasBaseAmounts(db: Db): Promise<boolean> {
  const [row] = await db.all<{ used: number }>(sql`
    SELECT EXISTS (SELECT 1 FROM ${expenses} WHERE ${expenses.roomId} = ${db.roomId})
        OR EXISTS (SELECT 1 FROM ${reimbursements} WHERE ${reimbursements.roomId} = ${db.roomId})
        OR EXISTS (SELECT 1 FROM ${commissionAccruals} WHERE ${commissionAccruals.roomId} = ${db.roomId}) AS used`);
  return row.used === 1;
}

/**
 * Switching the base invalidates all stored rates, which referred to the old
 * base; refused once stored base amounts exist, as they would silently change meaning.
 */
export async function setBaseCurrency(db: Db, currency: Currency): Promise<void> {
  if (currency === (await getBaseCurrency(db))) return;
  if (await hasBaseAmounts(db)) throw new AppError('settings.errors.baseCurrencyInUse');
  await db.batch([
    db
      .insert(roomSettings)
      .values({ roomId: db.roomId, key: BASE_CURRENCY_KEY, value: currency })
      .onConflictDoUpdate({ target: [roomSettings.roomId, roomSettings.key], set: { value: currency } }),
    db.delete(roomRates).where(eq(roomRates.roomId, db.roomId)),
  ]);
}

/** In place of a password hash until an invited person sets a password; no password matches it. */
export const INVITED = 'invited';

const listColumns = {
  ...userColumns,
  createdAt: users.createdAt,
  disabledAt: users.disabledAt,
  isSales: users.isSales,
  isRecruiter: users.isRecruiter,
  isOwner: users.isOwner,
  invited: sql<boolean>`${users.passwordHash} = ${INVITED}`.mapWith(Boolean),
};

export type UserListItem = User & { isOwner: boolean; invited: boolean; createdAt: number; disabledAt: number | null } & Record<Duty, boolean>;

/**
 * The employees of the room, deactivated ones included (they stay valid as historical
 * authors). Hosts are not employees of any room and are never listed.
 */
export async function listUsers(db: Db): Promise<UserListItem[]> {
  return db
    .select(listColumns)
    .from(users)
    .where(eq(users.roomId, db.roomId))
    .orderBy(asc(users.name));
}

/**
 * Everybody who may be named in this room's records (responsible person, assignee): its
 * employees and the hosts, deactivated ones included, so that a name is always found and a
 * form keeps the person who is already chosen.
 */
export async function listRoomPeople(db: Db): Promise<UserListItem[]> {
  return db
    .select(listColumns)
    .from(users)
    .where(or(eq(users.roomId, db.roomId), isNull(users.roomId)))
    .orderBy(asc(users.name));
}

/** People of the room who can sign in, for choosing someone to assign new work to. */
export async function listActiveUsers(db: Db): Promise<UserListItem[]> {
  return (await listRoomPeople(db)).filter((u) => u.disabledAt === null);
}

/**
 * Refuses a user id that may not be named in this room's records (a responsible person, an
 * assignee): only an employee of the room or a host may be. Somebody from another room is
 * "not found", exactly like an id that does not exist.
 */
export async function assertRoomUser(db: Db, userId: number, field?: string): Promise<void> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), or(eq(users.roomId, db.roomId), isNull(users.roomId))));
  if (!row) throw new AppError('settings.errors.userNotFound', field);
}

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 256;

function checkPassword(password: string): void {
  if (password.length < PASSWORD_MIN_LENGTH) throw new AppError('auth.errors.passwordTooShort', 'password');
  if (password.length > PASSWORD_MAX_LENGTH) throw new AppError('common.errors.invalid', 'password');
}

/** An employee of this room; a host or somebody from another room is "not found" here. */
async function requireUserRow(db: Db, userId: number) {
  const [row] = await db
    .select({ id: users.id, login: users.login, disabledAt: users.disabledAt })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.roomId, db.roomId)));
  if (!row) throw new AppError('settings.errors.userNotFound');
  return row;
}

/** What the employee does; decides in which «responsible» lists they are offered. */
export async function setDuties(db: Db, userId: number, { isSales, isRecruiter }: Record<Duty, boolean>): Promise<void> {
  await requireUserRow(db, userId);
  await db
    .update(users)
    .set({ isSales, isRecruiter })
    .where(and(eq(users.id, userId), eq(users.roomId, db.roomId)));
}

/** Everybody named in the room's records, so that filters can still find work of people without the duty now. */
export async function listAssigned(db: Db): Promise<{ acceptedBy: (number | null)[]; vacancyRecruiters: (number | null)[]; candidateRecruiters: (number | null)[]; attractedBy: (number | null)[] }> {
  const [accepted, vacancyRows, extraRows, candidateRows, attractedRows] = await Promise.all([
    db.selectDistinct({ id: vacancies.acceptedByUserId }).from(vacancies).where(eq(vacancies.roomId, db.roomId)),
    db.selectDistinct({ id: vacancies.responsibleUserId }).from(vacancies).where(eq(vacancies.roomId, db.roomId)),
    db.selectDistinct({ id: vacancyRecruiters.userId }).from(vacancyRecruiters).where(eq(vacancyRecruiters.roomId, db.roomId)),
    db.selectDistinct({ id: candidates.responsibleUserId }).from(candidates).where(eq(candidates.roomId, db.roomId)),
    db.selectDistinct({ id: candidates.attractedByUserId }).from(candidates).where(eq(candidates.roomId, db.roomId)),
  ]);
  return {
    acceptedBy: accepted.map((r) => r.id),
    vacancyRecruiters: [...vacancyRows, ...extraRows].map((r) => r.id),
    candidateRecruiters: candidateRows.map((r) => r.id),
    attractedBy: attractedRows.map((r) => r.id),
  };
}

/** Sets a new password of an employee of this room and ends all their sessions (they sign in again). */
export async function setPassword(db: Db, userId: number, password: string): Promise<void> {
  checkPassword(password);
  const user = await requireUserRow(db, userId);
  const passwordHash = await hashPassword(password);
  await db.batch([
    db.update(users).set({ passwordHash }).where(and(eq(users.id, userId), eq(users.roomId, db.roomId))),
    db.delete(sessions).where(eq(sessions.userId, userId)),
    // An invitation still in somebody's mailbox must not change the new password.
    db.delete(passwordLinks).where(eq(passwordLinks.userId, userId)),
    // Sign-in may be closed after wrong passwords; with the new one the employee signs in at once
    // (a deactivated one, as soon as they are activated again).
    forgetSignInAttempts(db, user.login),
  ]);
}

/** A host changes their own password. Their sessions stay open (the one that asks is among them). */
export async function setHostPassword(db: BaseDb, hostId: number, password: string): Promise<void> {
  checkPassword(password);
  const [host] = await db
    .select({ login: users.login })
    .from(users)
    .where(and(eq(users.id, hostId), isNull(users.roomId)));
  if (!host) throw new AppError('settings.errors.userNotFound');
  const passwordHash = await hashPassword(password);
  await db.batch([
    db.update(users).set({ passwordHash }).where(and(eq(users.id, hostId), isNull(users.roomId))),
    // Sign-in may be closed after wrong passwords; with the new one the host signs in at once.
    forgetSignInAttempts(db, host.login),
  ]);
}

/**
 * Deactivates an employee of this room (a departed one): they can no longer sign in and
 * their sessions end. Refused for yourself, by an acting user who is no longer active,
 * and for the last active user. The acting user may be a host working in the room. One conditional UPDATE decides, so two people
 * deactivating each other at the same moment cannot both succeed; the reason of
 * a refusal is read afterwards.
 */
export async function deactivateUser(db: Db, userId: number, actingUserId: number): Promise<void> {
  if (userId === actingUserId) throw new AppError('settings.errors.deactivateSelf');
  const actor = alias(users, 'actor');
  const other = alias(users, 'other');
  // Only constants inside the subqueries (no correlation), each on its own alias.
  const updated = await db
    .update(users)
    .set({ disabledAt: Date.now() })
    .where(
      and(
        eq(users.id, userId),
        eq(users.roomId, db.roomId),
        isNull(users.disabledAt),
        exists(
          db
            .select({ id: actor.id })
            .from(actor)
            .where(and(eq(actor.id, actingUserId), isNull(actor.disabledAt))),
        ),
        exists(
          db
            .select({ id: other.id })
            .from(other)
            .where(and(ne(other.id, userId), isNull(other.disabledAt))),
        ),
      ),
    )
    .returning({ id: users.id });
  if (updated.length === 0) {
    const target = await requireUserRow(db, userId);
    if (target.disabledAt !== null) throw new AppError('settings.errors.alreadyDeactivated');
    const [acting] = await db
      .select({ disabledAt: users.disabledAt })
      .from(users)
      .where(eq(users.id, actingUserId));
    if (!acting || acting.disabledAt !== null) throw new AppError('common.errors.unauthorized');
    throw new AppError('settings.errors.lastActiveUser');
  }
  await db.batch([
    db.delete(sessions).where(eq(sessions.userId, userId)),
    db.delete(passwordLinks).where(eq(passwordLinks.userId, userId)),
  ]);
}

/**
 * Lets a deactivated employee of this room sign in again. What was counted against their
 * login stays: forgotten here, it would let whoever manages the staff go on guessing a
 * colleague's password without end, by deactivating them and activating them again.
 *
 * The passwords tried while they were deactivated stay as well, though none of them could let
 * anybody in. They cannot be told for certain from the ones tried just before: a password that
 * began after the moment written down for the deactivation may still have been checked against
 * the working account. So nothing is forgotten by the time it was counted either.
 *
 * A new password is what opens sign-in at once.
 */
export async function reactivateUser(db: Db, userId: number): Promise<void> {
  await requireUserRow(db, userId);
  await db.update(users).set({ disabledAt: null }).where(and(eq(users.id, userId), eq(users.roomId, db.roomId)));
}

export async function hasUsers(db: BaseDb): Promise<boolean> {
  const [row] = await db.select({ id: users.id }).from(users).limit(1);
  return row !== undefined;
}

/**
 * Adds an employee to this room. Logins are unique across all rooms: one sign-in page serves everybody.
 * What was counted against the login stays: the program itself adds employees by invitation
 * (`createInvited`), and there the count is forgotten when they set their password by the link.
 */
export async function createUser(
  db: Db,
  input: { login: string; name: string; password: string } & Partial<Record<Duty, boolean>>,
): Promise<User> {
  checkPassword(input.password);
  const login = normalizeLogin(input.login);
  const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.login, login));
  if (taken) throw new AppError('settings.errors.loginTaken', 'login');
  const [user] = await db
    .insert(users)
    .values({
      login,
      name: input.name.trim(),
      passwordHash: await hashPassword(input.password),
      roomId: db.roomId,
      isSales: input.isSales ?? false,
      isRecruiter: input.isRecruiter ?? false,
    })
    .returning(userColumns);
  return user;
}

/**
 * Adds another host: an account above the rooms, with the same rights as the first one
 * (it can create, enter and delete any room). Logins are unique across the installation.
 */
export async function createHost(db: BaseDb, input: { login: string; name: string; password: string }): Promise<User> {
  checkPassword(input.password);
  const login = normalizeLogin(input.login);
  const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.login, login));
  if (taken) throw new AppError('settings.errors.loginTaken', 'login');
  const [[user]] = await db.batch([
    db
      .insert(users)
      .values({ login, name: input.name.trim(), passwordHash: await hashPassword(input.password), roomId: null })
      .returning(userColumns),
    // Somebody may have tried this login before the account existed; the new host signs in at once.
    forgetSignInAttempts(db, login),
  ]);
  return user;
}

/**
 * Creates the very first user: the host (no room; they create the rooms). The insert only
 * happens while the users table is empty, and the check is part of the statement itself, so
 * concurrent setups cannot both succeed.
 */
export async function createFirstUser(
  db: BaseDb,
  input: { login: string; name: string; password: string },
): Promise<User> {
  const login = normalizeLogin(input.login);
  const passwordHash = await hashPassword(input.password);
  const noAccounts = sql`NOT EXISTS (SELECT 1 FROM ${users})`;
  // One batch, so both happen or neither does: an account left behind by a request that
  // was answered with an error could not be asked for again.
  const [, [user]] = await db.batch([
    // Somebody may have tried this login while there was no account; the host signs in at
    // once. Under the condition of the insert, and before it, while the condition can still
    // hold: anybody may ask for the first host, and a refusal must forget nothing.
    forgetSignInAttempts(db, login, noAccounts),
    db.all<User>(sql`
      INSERT INTO ${users} (login, name, passwordHash, createdAt)
      SELECT ${login}, ${input.name.trim()}, ${passwordHash}, ${Date.now()}
      WHERE ${noAccounts}
      RETURNING id, login, name`),
  ]);
  if (!user) throw new AppError('auth.errors.alreadySetUp');
  // A plain object: inside a batch the driver hands over its own kind of row.
  return { id: user.id, login: user.login, name: user.name };
}
