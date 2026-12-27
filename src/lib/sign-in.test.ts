import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { and, gt, lte, sql } from 'drizzle-orm';
import { migrate as runMigrations } from 'drizzle-orm/libsql/migrator';
import { describe, expect, it, vi } from 'vitest';
import { closeDb, createDb, type BaseDb } from '@/db';
import { migrate } from '@/db/migrate';
import { loginAttempts } from '@/db/schema';
import { acceptLink, issueLink } from '@/features/settings/invites';
import {
  createFirstUser,
  createHost,
  createUser,
  deactivateUser,
  hasUsers,
  reactivateUser,
  setHostPassword,
  setPassword,
} from '@/features/settings/service';
import { LOCALES } from '@/i18n/config';
import { loadMessages } from '@/i18n/messages';
import { AppError } from '@/lib/action';
import { createBaseTestDb, createTestDb } from '@/test/db';
import { authenticate, hashPassword } from './auth';
import { SIGN_IN_LOCK_MS, addressOf, signIn, type SignInResult } from './sign-in';

// The check of a password is the real one; it is only noted every time it is made. Whether a
// password was looked at does not show in the answer, and some tests below are about just that.
vi.mock(import('./auth'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, authenticate: vi.fn(original.authenticate) };
});
const checks = vi.mocked(authenticate);

const MINUTE = 60_000;
/** A fixed moment, so that nothing here depends on the clock. */
const T = Date.UTC(2026, 11, 27, 9, 0, 0);

/** The address Anna herself works from. */
const HOME = '203.0.113.10';
/** The address of somebody who guesses her password. */
const ELSEWHERE = '198.51.100.20';
/** Five more addresses, for guessing from many places at once. */
const MANY = ['192.0.2.1', '192.0.2.2', '192.0.2.3', '192.0.2.4', '192.0.2.5'];

const INVALID = { ok: false, error: 'auth.errors.invalidCredentials' };
const CLOSED = { ok: false, error: 'auth.errors.tooManyAttempts' };

async function roomWithAnna() {
  const db = await createTestDb();
  const anna = await createUser(db, { login: 'anna', name: 'Anna', password: 'password1' });
  return { db, anna };
}

/** Types a wrong password `times` times in a row at the moment `at`; returns the answers. */
async function guess(db: BaseDb, login: string, times: number, at: number, address = HOME): Promise<SignInResult[]> {
  const answers: SignInResult[] = [];
  for (let i = 0; i < times; i++) answers.push(await signIn(db, login, `wrong-${i}`, address, at));
  return answers;
}

/**
 * Wrong passwords from the five addresses, four from each: twenty in all, or the first
 * `total` of them. None of the addresses closes.
 */
async function guessFromMany(db: BaseDb, login: string, at: number, total = 20): Promise<SignInResult[]> {
  const answers: SignInResult[] = [];
  for (const [i, address] of MANY.entries()) {
    answers.push(...(await guess(db, login, Math.min(4, total - 4 * i), at, address)));
  }
  return answers;
}

describe('signIn from one address', () => {
  it('signs in with the right password', async () => {
    const { db, anna } = await roomWithAnna();
    expect(await signIn(db, 'anna', 'password1', HOME, T)).toEqual({
      ok: true,
      user: { id: anna.id, login: 'anna', name: 'Anna', isHost: false },
    });
  });

  it('answers a wrong password with the usual message', async () => {
    const { db } = await roomWithAnna();
    expect(await signIn(db, 'anna', 'wrong', HOME, T)).toEqual(INVALID);
  });

  it('closes sign-in at the fifth wrong password in a row', async () => {
    const { db } = await roomWithAnna();
    expect(await guess(db, 'anna', 5, T)).toEqual([INVALID, INVALID, INVALID, INVALID, CLOSED]);
  });

  it('still checks the fifth password: the right one signs in', async () => {
    const { db } = await roomWithAnna();
    await guess(db, 'anna', 4, T);
    expect(await signIn(db, 'anna', 'password1', HOME, T)).toMatchObject({ ok: true });
  });

  it('refuses even the right password while sign-in is closed', async () => {
    const { db } = await roomWithAnna();
    await guess(db, 'anna', 5, T);
    expect(await signIn(db, 'anna', 'password1', HOME, T + MINUTE)).toEqual(CLOSED);
  });

  it('does not look at the password while sign-in from the address is closed', async () => {
    const { db } = await roomWithAnna();
    await guess(db, 'anna', 5, T);
    // Checking a password is slow on purpose: a closed sign-in must not be a way to keep the
    // server busy, and how long the answer takes must not tell a right password from a wrong one.
    checks.mockClear();
    expect(await guess(db, 'anna', 3, T + MINUTE)).toEqual([CLOSED, CLOSED, CLOSED]);
    expect(checks).not.toHaveBeenCalled();
  });

  it('opens sign-in again by itself after fifteen minutes', async () => {
    const { db } = await roomWithAnna();
    await guess(db, 'anna', 5, T);
    expect(await signIn(db, 'anna', 'password1', HOME, T + 15 * MINUTE - 1)).toEqual(CLOSED);
    expect(await signIn(db, 'anna', 'password1', HOME, T + 15 * MINUTE)).toMatchObject({ ok: true });
  });

  it('does not keep sign-in closed longer when somebody goes on trying', async () => {
    const { db } = await roomWithAnna();
    await guess(db, 'anna', 5, T);
    expect(await guess(db, 'anna', 3, T + 14 * MINUTE)).toEqual([CLOSED, CLOSED, CLOSED]);
    expect(await signIn(db, 'anna', 'password1', HOME, T + 15 * MINUTE)).toMatchObject({ ok: true });
  });

  it('counts anew once the closure is over', async () => {
    const { db } = await roomWithAnna();
    await guess(db, 'anna', 5, T);
    expect(await guess(db, 'anna', 5, T + 15 * MINUTE)).toEqual([INVALID, INVALID, INVALID, INVALID, CLOSED]);
  });

  it('forgets the wrong passwords after a successful sign-in', async () => {
    const { db } = await roomWithAnna();
    await guess(db, 'anna', 4, T);
    await signIn(db, 'anna', 'password1', HOME, T);
    expect(await guess(db, 'anna', 4, T)).toEqual([INVALID, INVALID, INVALID, INVALID]);
  });

  it('counts the wrong passwords of the fifteen minutes that follow the first one', async () => {
    const { db } = await roomWithAnna();
    const answers: SignInResult[] = [];
    for (const minutes of [0, 4, 8, 12]) answers.push(await signIn(db, 'anna', 'wrong', HOME, T + minutes * MINUTE));
    answers.push(await signIn(db, 'anna', 'wrong', HOME, T + 15 * MINUTE - 1));
    expect(answers).toEqual([INVALID, INVALID, INVALID, INVALID, CLOSED]);
  });

  it('starts the count again fifteen minutes after the first wrong password', async () => {
    const { db } = await roomWithAnna();
    await guess(db, 'anna', 2, T);
    await guess(db, 'anna', 2, T + 10 * MINUTE);
    // Five minutes after the last wrong password, fifteen after the first: a new count.
    expect(await guess(db, 'anna', 4, T + 15 * MINUTE)).toEqual([INVALID, INVALID, INVALID, INVALID]);
  });

  it('treats a login that nobody has the same way', async () => {
    const { db } = await roomWithAnna();
    expect(await guess(db, 'nobody', 5, T)).toEqual([INVALID, INVALID, INVALID, INVALID, CLOSED]);
  });

  it('closes only the login that was guessed', async () => {
    const { db } = await roomWithAnna();
    await createUser(db, { login: 'boris', name: 'Boris', password: 'password2' });
    await guess(db, 'anna', 5, T);
    expect(await signIn(db, 'boris', 'password2', HOME, T)).toMatchObject({ ok: true, user: { login: 'boris' } });
  });

  it('counts one login whatever its case and the spaces around it', async () => {
    const { db } = await roomWithAnna();
    const answers: SignInResult[] = [];
    for (const login of ['anna', 'Anna', ' ANNA ', 'aNNa', 'anna ']) answers.push(await signIn(db, login, 'wrong', HOME, T));
    expect(answers).toEqual([INVALID, INVALID, INVALID, INVALID, CLOSED]);
  });

  it('does not take a login with a zero character added for the login itself', async () => {
    const { db } = await roomWithAnna();
    // Were «anna» followed by a zero character let in as «anna», every such variant would have a count of its own.
    expect(await signIn(db, 'anna\0', 'password1', HOME, T)).toEqual(INVALID);
  });

  it('checks no more than five passwords of many sent at once', async () => {
    const { db } = await roomWithAnna();
    // Twenty attempts at the same moment, the last of them with the right password. If an
    // attempt were counted only after its password is checked, all twenty would be checked
    // before the first of them is counted, and the right password would sign in.
    checks.mockClear();
    const answers = await Promise.all(
      Array.from({ length: 20 }, (_, i) => signIn(db, 'anna', i === 19 ? 'password1' : `wrong-${i}`, HOME, T)),
    );
    expect(checks).toHaveBeenCalledTimes(5);
    expect(answers.filter((a) => a.ok)).toHaveLength(0);
    expect(answers.filter((a) => !a.ok && a.error === INVALID.error)).toHaveLength(4);
    expect(answers.filter((a) => !a.ok && a.error === CLOSED.error)).toHaveLength(16);
  });

  it('counts attempts that come without an address together', async () => {
    const { db } = await roomWithAnna();
    expect(await guess(db, 'anna', 5, T, '')).toEqual([INVALID, INVALID, INVALID, INVALID, CLOSED]);
  });
});

describe('signIn from different addresses', () => {
  it('lets the person in from their address when a stranger has closed sign-in from another', async () => {
    const { db } = await roomWithAnna();
    expect(await guess(db, 'anna', 5, T, ELSEWHERE)).toEqual([INVALID, INVALID, INVALID, INVALID, CLOSED]);
    expect(await signIn(db, 'anna', 'password1', HOME, T)).toMatchObject({ ok: true, user: { login: 'anna' } });
  });

  it('keeps the address of the stranger closed after the person has signed in', async () => {
    const { db } = await roomWithAnna();
    await guess(db, 'anna', 5, T, ELSEWHERE);
    await signIn(db, 'anna', 'password1', HOME, T);
    expect(await signIn(db, 'anna', 'password1', ELSEWHERE, T + MINUTE)).toEqual(CLOSED);
  });

  it('does not let one address close the login for everybody, however long it tries', async () => {
    const { db } = await roomWithAnna();
    const answers = await guess(db, 'anna', 25, T, ELSEWHERE);
    expect(answers.filter((a) => !a.ok && a.error === CLOSED.error)).toHaveLength(21);
    expect(await signIn(db, 'anna', 'password1', HOME, T)).toMatchObject({ ok: true });
  });

  it('closes the login for every address at the twentieth wrong password from different addresses', async () => {
    const { db } = await roomWithAnna();
    const answers = await guessFromMany(db, 'anna', T);
    expect(answers).toEqual([...Array.from({ length: 19 }, () => INVALID), CLOSED]);
    expect(await signIn(db, 'anna', 'password1', HOME, T + MINUTE)).toEqual(CLOSED);
  });

  it('does not look at the password while the login is closed for everybody', async () => {
    const { db } = await roomWithAnna();
    await guessFromMany(db, 'anna', T);
    checks.mockClear();
    expect(await guess(db, 'anna', 3, T + MINUTE)).toEqual([CLOSED, CLOSED, CLOSED]);
    expect(checks).not.toHaveBeenCalled();
  });

  it('still checks the twentieth password: the right one signs in', async () => {
    const { db } = await roomWithAnna();
    await guessFromMany(db, 'anna', T, 19);
    expect(await signIn(db, 'anna', 'password1', HOME, T)).toMatchObject({ ok: true });
  });

  it('forgets the count of all addresses after a successful sign-in', async () => {
    const { db } = await roomWithAnna();
    await guessFromMany(db, 'anna', T, 18);
    await signIn(db, 'anna', 'password1', HOME, T);
    // Eighteen wrong passwords and Anna's own sign-in: had they stayed counted, this one would be the twentieth.
    expect(await guess(db, 'anna', 1, T, ELSEWHERE)).toEqual([INVALID]);
  });

  it('opens the login for every address again after fifteen minutes', async () => {
    const { db } = await roomWithAnna();
    await guessFromMany(db, 'anna', T);
    expect(await signIn(db, 'anna', 'password1', HOME, T + 15 * MINUTE - 1)).toEqual(CLOSED);
    expect(await signIn(db, 'anna', 'password1', HOME, T + 15 * MINUTE)).toMatchObject({ ok: true });
  });

  it('does not count against an address what it tries while the login is closed for everybody', async () => {
    const { db } = await roomWithAnna();
    await guessFromMany(db, 'anna', T);
    expect(await guess(db, 'anna', 5, T + MINUTE)).toEqual([CLOSED, CLOSED, CLOSED, CLOSED, CLOSED]);
    // Had those five been counted, Anna's own address would stay closed for one more minute.
    expect(await signIn(db, 'anna', 'password1', HOME, T + 15 * MINUTE)).toMatchObject({ ok: true });
  });

  it('does not close the login for everybody when two addresses guess slowly for a long time', async () => {
    const { db } = await roomWithAnna();
    // Two wrong passwords from each of two addresses every ten minutes: eight in any fifteen
    // minutes, twenty-four in an hour. Counted without a limit in time, they would reach twenty.
    const answers: SignInResult[] = [];
    for (const minutes of [0, 10, 20, 30, 40, 50]) {
      answers.push(...(await guess(db, 'anna', 2, T + minutes * MINUTE, MANY[0])));
      answers.push(...(await guess(db, 'anna', 2, T + minutes * MINUTE, MANY[1])));
    }
    expect(answers).toEqual(Array.from({ length: 24 }, () => INVALID));
    expect(await signIn(db, 'anna', 'password1', HOME, T + 50 * MINUTE)).toMatchObject({ ok: true });
  });
});

describe('what signIn keeps in the database', () => {
  it('stores neither what was typed in the login field nor the address', async () => {
    const { db } = await roomWithAnna();
    // People type their password into the login field by mistake.
    await signIn(db, 'Typed-By-Mistake-123', 'wrong', HOME, T);
    const rows = await db.select().from(loginAttempts);
    expect(rows).toHaveLength(2);
    const stored = JSON.stringify(rows).toLowerCase();
    expect(stored).not.toContain('typed-by-mistake-123');
    expect(stored).not.toContain(HOME);
  });

  it('drops the records of attempts that no longer count and keeps the ones that do', async () => {
    const { db } = await roomWithAnna();
    await signIn(db, 'ghost-1', 'wrong', HOME, T);
    await signIn(db, 'ghost-2', 'wrong', HOME, T + 10 * MINUTE);
    await signIn(db, 'ghost-3', 'wrong', HOME, T + 20 * MINUTE);
    // Two records for a login: one of the address, one of all addresses. Those of ghost-1 are gone.
    expect(await db.select().from(loginAttempts)).toHaveLength(4);
    // The wrong password of ghost-2 is ten minutes old and still counts: four more close it.
    expect(await guess(db, 'ghost-2', 4, T + 20 * MINUTE)).toEqual([INVALID, INVALID, INVALID, CLOSED]);
  });

  it('drops the records of attempts that no longer count after a right password too', async () => {
    const { db } = await roomWithAnna();
    await signIn(db, 'ghost', 'wrong', ELSEWHERE, T);
    expect(await signIn(db, 'anna', 'password1', HOME, T + 20 * MINUTE)).toMatchObject({ ok: true });
    // Anna's own records go with her sign-in; those of ghost are twenty minutes old.
    expect(await db.select().from(loginAttempts)).toHaveLength(0);
  });

  it('keeps sign-in closed while older records are dropped', async () => {
    const { db } = await roomWithAnna();
    await guess(db, 'anna', 4, T);
    expect(await signIn(db, 'anna', 'wrong', HOME, T + 14 * MINUTE)).toEqual(CLOSED);
    // Somebody else's wrong password, twenty minutes after Anna's first: her count is old by
    // now, but the closure that began at the fourteenth minute still has nine minutes to go.
    await signIn(db, 'ghost', 'wrong', ELSEWHERE, T + 20 * MINUTE);
    expect(await signIn(db, 'anna', 'password1', HOME, T + 20 * MINUTE)).toEqual(CLOSED);
    expect(await signIn(db, 'anna', 'password1', HOME, T + 29 * MINUTE)).toMatchObject({ ok: true });
  });

  /**
   * On every attempt, for any login, the clean-up reads the records counted from more than
   * fifteen minutes ago. One that it may not drop yet, being closed still, must not be among
   * them: whoever sends many logins closed like this would make every attempt read them all.
   */
  function readInVain(db: BaseDb, at: number) {
    return db
      .select()
      .from(loginAttempts)
      .where(and(lte(loginAttempts.since, at - 15 * MINUTE), gt(loginAttempts.lockedUntil, at)));
  }

  it('leaves no record closed for an address where the clean-up would read it without dropping it', async () => {
    const { db } = await roomWithAnna();
    await guess(db, 'anna', 4, T);
    // The fifth wrong password comes fourteen minutes after the first: closed until T + 29 minutes.
    expect(await signIn(db, 'anna', 'wrong', HOME, T + 14 * MINUTE)).toEqual(CLOSED);
    expect(await readInVain(db, T + 20 * MINUTE)).toHaveLength(0);
  });

  it('leaves no record closed for everybody where the clean-up would read it without dropping it', async () => {
    const { db } = await roomWithAnna();
    await guessFromMany(db, 'anna', T, 19);
    // The twentieth wrong password comes fourteen minutes after the first, from one more
    // address: the login is closed for everybody until T + 29 minutes.
    expect(await signIn(db, 'anna', 'wrong', HOME, T + 14 * MINUTE)).toEqual(CLOSED);
    expect(await signIn(db, 'anna', 'password1', ELSEWHERE, T + 20 * MINUTE)).toEqual(CLOSED);
    expect(await readInVain(db, T + 20 * MINUTE)).toHaveLength(0);
  });
});

describe('a new password', () => {
  it('set by a manager of the room opens sign-in at once', async () => {
    const { db, anna } = await roomWithAnna();
    await guess(db, 'anna', 5, T);
    await setPassword(db, anna.id, 'password2');
    expect(await signIn(db, 'anna', 'password2', HOME, T)).toMatchObject({ ok: true, user: { login: 'anna' } });
  });

  it('set by a manager of the room opens a login that was closed for every address', async () => {
    const { db, anna } = await roomWithAnna();
    await guessFromMany(db, 'anna', T);
    await setPassword(db, anna.id, 'password2');
    expect(await signIn(db, 'anna', 'password2', HOME, T)).toMatchObject({ ok: true, user: { login: 'anna' } });
  });

  it('set by a link opens sign-in at once', async () => {
    const { db, anna } = await roomWithAnna();
    await guess(db, 'anna', 5, T);
    await acceptLink(db, await issueLink(db, anna.id, 'reset', T), 'password2', T);
    expect(await signIn(db, 'anna', 'password2', HOME, T)).toMatchObject({ ok: true, user: { login: 'anna' } });
  });

  it('set by a host for themselves opens sign-in at once', async () => {
    const db = await createBaseTestDb();
    const host = await createHost(db, { login: 'host', name: 'Host', password: 'password1' });
    await guess(db, 'host', 5, T);
    await setHostPassword(db, host.id, 'password2');
    expect(await signIn(db, 'host', 'password2', HOME, T)).toMatchObject({ ok: true, user: { login: 'host', isHost: true } });
  });

  it('set by a host for themselves is not stored when the count cannot be forgotten', async () => {
    const db = await createBaseTestDb();
    const host = await createHost(db, { login: 'host', name: 'Host', password: 'password1' });
    // Without the table, forgetting the count fails. The host is told that nothing was saved,
    // so the old password must be the one that still works.
    await db.run(sql`DROP TABLE ${loginAttempts}`);
    await expect(setHostPassword(db, host.id, 'password2')).rejects.toThrow(/loginAttempts/);
    expect(await authenticate(db, 'host', 'password1')).toMatchObject({ login: 'host' });
    expect(await authenticate(db, 'host', 'password2')).toBeNull();
  });
});

describe('an account that could not sign in until now', () => {
  it('lets a new host in at once even if somebody tried that login before the account existed', async () => {
    const db = await createBaseTestDb();
    expect(await guess(db, 'host', 5, T)).toEqual([INVALID, INVALID, INVALID, INVALID, CLOSED]);
    await createHost(db, { login: 'host', name: 'Host', password: 'password1' });
    expect(await signIn(db, 'host', 'password1', HOME, T)).toMatchObject({ ok: true, user: { login: 'host', isHost: true } });
  });

  it('lets the first host in at once even if somebody tried that login before the account existed', async () => {
    const db = await createBaseTestDb();
    expect(await guess(db, 'owner', 5, T)).toEqual([INVALID, INVALID, INVALID, INVALID, CLOSED]);
    // Made while the site is being put up, the first host has no session and signs in like everybody.
    await createFirstUser(db, { login: 'owner', name: 'Owner', password: 'password1' });
    expect(await signIn(db, 'owner', 'password1', HOME, T)).toMatchObject({ ok: true, user: { login: 'owner', isHost: true } });
  });

  it('makes no first host when the count cannot be forgotten', async () => {
    const db = await createBaseTestDb();
    // Without the table, forgetting the count fails. Whoever asked is told that it did not
    // work, so no account may be left behind: with one, the same request could not be repeated.
    await db.run(sql`DROP TABLE ${loginAttempts}`);
    await expect(createFirstUser(db, { login: 'owner', name: 'Owner', password: 'password1' })).rejects.toThrow(
      /loginAttempts/,
    );
    expect(await hasUsers(db)).toBe(false);
  });
});

describe('an employee who is deactivated and activated again', () => {
  // Nothing in the program compares the time of a count with the time of the deactivation, and
  // these tests are what keeps it so. `deactivateUser` writes down the time of the clock, so the
  // moments here are taken from the clock too: "before" and "after" then mean what they say, and
  // forgetting only what was counted after the deactivation would fail the second test.

  it('keeps the count of wrong passwords from before the deactivation', async () => {
    const { db, anna } = await roomWithAnna();
    const boss = await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' });
    const before = Date.now() - MINUTE;
    expect(await guess(db, 'anna', 5, before)).toEqual([INVALID, INVALID, INVALID, INVALID, CLOSED]);
    // Were the count forgotten here, whoever manages the staff of the room could go on guessing
    // a colleague's password without end: five passwords, deactivate, activate again, five more.
    await deactivateUser(db, anna.id, boss.id);
    await reactivateUser(db, anna.id);
    expect(await signIn(db, 'anna', 'password1', HOME, before)).toEqual(CLOSED);
  });

  it('waits out a closure they ran into while deactivated', async () => {
    const { db, anna } = await roomWithAnna();
    const boss = await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' });
    await deactivateUser(db, anna.id, boss.id);
    const after = Date.now() + MINUTE;
    // While deactivated, even the right password is answered and counted as a wrong one.
    const answers: SignInResult[] = [];
    for (let i = 0; i < 5; i++) answers.push(await signIn(db, 'anna', 'password1', HOME, after));
    expect(answers).toEqual([INVALID, INVALID, INVALID, INVALID, CLOSED]);
    await reactivateUser(db, anna.id);
    // These are not forgotten either. They cannot be told for certain from passwords tried just
    // before: one that began after the moment written down for the deactivation may still have
    // been checked against the working account.
    expect(await signIn(db, 'anna', 'password1', HOME, after)).toEqual(CLOSED);
    expect(await signIn(db, 'anna', 'password1', HOME, after + SIGN_IN_LOCK_MS)).toMatchObject({
      ok: true,
      user: { login: 'anna' },
    });
  });
});

describe('a request that changes nothing about an account', () => {
  it('keeps the count of a login that is taken when a host is asked for with it', async () => {
    const db = await createBaseTestDb();
    await createHost(db, { login: 'host', name: 'Host', password: 'password1' });
    await guess(db, 'host', 5, T);
    await expect(createHost(db, { login: 'host', name: 'Other', password: 'password2' })).rejects.toEqual(
      new AppError('settings.errors.loginTaken', 'login'),
    );
    expect(await signIn(db, 'host', 'password1', HOME, T)).toEqual(CLOSED);
  });

  it('keeps the count of a login when the first host is asked for and accounts exist already', async () => {
    const { db } = await roomWithAnna();
    await guess(db, 'anna', 5, T);
    // The setup page answers anybody. Were the count forgotten here, guessing could go on without end.
    await expect(createFirstUser(db, { login: 'anna', name: 'Other', password: 'password2' })).rejects.toEqual(
      new AppError('auth.errors.alreadySetUp'),
    );
    expect(await signIn(db, 'anna', 'password1', HOME, T)).toEqual(CLOSED);
  });
});

describe('addressOf', () => {
  /** A server of one's own whose owner says that a proxy in front of it writes the header. */
  const BEHIND_PROXY = { HR_TRUST_PROXY: 'true' };
  const read = (forwardedFor: string | null) => addressOf(forwardedFor, BEHIND_PROXY);

  it('takes a single address as it is', () => {
    expect(read('203.0.113.7')).toBe('203.0.113.7');
  });

  it('takes the last address of a list: the one the nearest proxy saw, not what the sender wrote', () => {
    expect(read('198.51.100.1, 10.0.0.1,203.0.113.7')).toBe('203.0.113.7');
  });

  it('gives an empty address when there is none', () => {
    expect([read(null), read(''), read('  ')]).toEqual(['', '', '']);
  });

  it('gives an empty address when the last entry is empty: the one before it came with the request', () => {
    expect([read('203.0.113.7, '), read('203.0.113.7,')]).toEqual(['', '']);
  });

  it('reads the header on Vercel, which writes it itself', () => {
    expect(addressOf('203.0.113.7', { VERCEL: '1', VERCEL_ENV: 'production' })).toBe('203.0.113.7');
    expect(addressOf('203.0.113.7', { VERCEL: '1', VERCEL_ENV: 'preview' })).toBe('203.0.113.7');
  });

  it('does not read the header where nobody is known to write it: there the sender writes what they like', () => {
    expect(addressOf('203.0.113.7', {})).toBe('');
    expect(addressOf('203.0.113.7', { HR_TRUST_PROXY: 'false' })).toBe('');
    expect(addressOf('203.0.113.7', { HR_TRUST_PROXY: '' })).toBe('');
    // A computer that only downloaded the variables of the project on Vercel.
    expect(addressOf('203.0.113.7', { VERCEL: '1', VERCEL_ENV: 'development' })).toBe('');
  });

  it('leaves out the port that some proxies write after the address', () => {
    expect(read('203.0.113.7:54321')).toBe('203.0.113.7');
    expect(read('[2001:db8:1:2::9]:54321')).toBe('2001:db8:1:2::/64');
    expect(read('[2001:db8:1:2::9]')).toBe('2001:db8:1:2::/64');
  });

  it('gives an empty address for what is not an address', () => {
    const notAddresses = [
      'unknown',
      '203.0.113',
      '203.0.113.7.1',
      '203.0.113.256',
      '203.0.113.7:',
      '203.0.113.7:http',
      '2001:db8::g',
      '2001:db8:::1',
      '[2001:db8::1',
      '2001:db8::1]:443',
      '[203.0.113.7',
      '<b>',
    ];
    expect(notAddresses.map(read)).toEqual(notAddresses.map(() => ''));
  });

  it('counts an IPv6 address by its network: whoever has one address has all of that network', () => {
    const network = '2001:db8:1:2::/64';
    expect(read('2001:db8:1:2::1')).toBe(network);
    expect(read(' 2001:DB8:1:2:FFFF:FFFF:FFFF:FFFF ')).toBe(network);
    expect(read('2001:0db8:0001:0002:0000:0000:0000:0001')).toBe(network);
    expect(read('2001:db8:1:2:a:b:c:d%eth0')).toBe(network);
    // The name of a network card after «%» may have dots and colons of its own.
    expect(read('2001:db8::5:6:7:8%eth0.100:1')).toBe('2001:db8:0:0::/64');
    expect(read('2001:db8:1:2::203.0.113.7')).toBe(network);
    // The last two groups written as an IPv4 address are two groups, not one.
    expect(read('::1:2:3:4:5.6.7.8')).toBe('0:0:1:2::/64');
    expect(read('2001:db8:1:3::1')).toBe('2001:db8:1:3::/64');
    // The gap of zeros may fall anywhere, the network part included.
    expect(read('2001:db8:1::2:0:0:1')).toBe('2001:db8:1:0::/64');
    expect(read('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(read('1:2:3:4:5:6:7::')).toBe('1:2:3:4::/64');
    expect(read('::2:3:4:5:6:7:8')).toBe('0:2:3:4::/64');
    expect(read('::1')).toBe('0:0:0:0::/64');
  });

  it('reads an IPv4 address written as an IPv6 one as the IPv4 address it is', () => {
    expect(read('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(read('::FFFF:CB00:7107')).toBe('203.0.113.7');
    expect(read('0:0:0:0:0:ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(read('[::ffff:203.0.113.7]:54321')).toBe('203.0.113.7');
  });
});

describe('the message about too many attempts', () => {
  it.each(LOCALES)('says in "%s" for how many minutes sign-in is closed', async (locale) => {
    const { auth } = await loadMessages(locale);
    const text = (auth.errors as Record<string, string>).tooManyAttempts;
    expect(text).toMatch(new RegExp(`\\b${SIGN_IN_LOCK_MS / MINUTE}\\b`));
  });
});

describe('migration login_attempts', () => {
  it('applies on top of a database of the previous release and keeps its users', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hr-migrate-'));
    try {
      // The migrations folder as the previous release had it: everything up to 0014.
      const previous = path.join(dir, 'drizzle');
      await fs.mkdir(path.join(previous, 'meta'), { recursive: true });
      const journal = JSON.parse(await fs.readFile(path.join('drizzle', 'meta', '_journal.json'), 'utf8')) as {
        entries: { idx: number; tag: string }[];
      };
      journal.entries = journal.entries.filter((entry) => entry.idx <= 14);
      for (const { tag } of journal.entries) {
        await fs.copyFile(path.join('drizzle', `${tag}.sql`), path.join(previous, `${tag}.sql`));
      }
      await fs.writeFile(path.join(previous, 'meta', '_journal.json'), JSON.stringify(journal));

      const db = createDb(`file:${path.join(dir, 'x.db')}`);
      try {
        await runMigrations(db, { migrationsFolder: previous });
        // A host as the previous release stored one: its code knew nothing of the new table.
        // In plain SQL: the schema of today may name columns that this database has not got yet.
        await db.run(
          sql`INSERT INTO users (login, name, passwordHash, createdAt) VALUES ('old', 'Old', ${await hashPassword('password1')}, 1)`,
        );

        await migrate(db);
        expect(await signIn(db, 'old', 'password1', HOME, T)).toMatchObject({ ok: true, user: { login: 'old' } });
        expect(await guess(db, 'old', 5, T)).toEqual([INVALID, INVALID, INVALID, INVALID, CLOSED]);
      } finally {
        closeDb(db);
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
