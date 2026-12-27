import { createHash } from 'node:crypto';
import { isIPv4, isIPv6 } from 'node:net';
import { and, eq, gt, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import type { BaseDb } from '@/db';
import { loginAttempts } from '@/db/schema';
import { authenticate, normalizeLogin, type User } from './auth';
import { onVercel, type EnvLike } from './hosting';

/**
 * Sign-in that cannot be used to find a password by trying.
 *
 * Wrong passwords are counted for a login twice: from one address and from all addresses
 * together. The count of an address is the tight one, so that a stranger who guesses closes
 * sign-in only from where they sit, not for the person at their own address. The count of
 * all addresses is the loose one behind it, for guessing from many addresses at once.
 * Where addresses are not known (see `addressOf`) everybody counts as one address, and the
 * tight count closes sign-in for all.
 * A count runs for `WINDOW_MS` from its first password and then begins again.
 */

/** Wrong passwords for a login from one address that close sign-in from that address. */
const ADDRESS_LIMIT = 5;
/** Wrong passwords for a login from all addresses together that close it for everybody. */
const LOGIN_LIMIT = 20;
/** For how long passwords are counted, from the first of them. */
const WINDOW_MS = 15 * 60_000;
/** For how long sign-in stays closed after too many wrong passwords. */
export const SIGN_IN_LOCK_MS = 15 * 60_000;

/** `source` of the record that counts all addresses of a login together. */
const EVERYWHERE = '';

const INVALID = { ok: false, error: 'auth.errors.invalidCredentials' } as const;
const CLOSED = { ok: false, error: 'auth.errors.tooManyAttempts' } as const;

export type SignInResult = { ok: true; user: User & { isHost: boolean } } | typeof INVALID | typeof CLOSED;

function fingerprint(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/**
 * The address a request came from, out of its `x-forwarded-for` header. Empty when it is not
 * known; such requests are counted together.
 *
 * The header is read only where a proxy in front of the program is known to write it: on
 * Vercel, and on a server of one's own that says so with `HR_TRUST_PROXY=true`. Anywhere else
 * it is what the sender wrote, and a new address with every password would be a way around
 * the count of an address. Of several addresses the last one counts: the nearest proxy saw it
 * itself, the ones before it came with the request.
 */
export function addressOf(forwardedFor: string | null, env: EnvLike = process.env): string {
  if (!onVercel(env) && env.HR_TRUST_PROXY !== 'true') return '';
  return counted(forwardedFor?.split(',').at(-1)?.trim() ?? '');
}

/**
 * What is counted as one address, for an address as a proxy writes it; empty for what is not
 * an address. An IPv6 address is counted by its network, the first 64 bits: whoever has one
 * address has every address of that network, a new one for each password.
 */
function counted(written: string): string {
  // With a port and in brackets: «203.0.113.7:443», «[2001:db8::1]:443», «[2001:db8::1]».
  const address = /^\[([^\]]*)\](?::\d+)?$/.exec(written)?.[1] ?? /^([^:]*):\d+$/.exec(written)?.[1] ?? written;
  if (isIPv4(address)) return address;
  if (!isIPv6(address)) return '';
  const groups = groupsOf(address);
  // An IPv4 address written as an IPv6 one: «::ffff:203.0.113.7».
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff].join('.');
  }
  return `${groups.slice(0, 4).map((group) => group.toString(16)).join(':')}::/64`;
}

/** The eight groups of an IPv6 address, as numbers. */
function groupsOf(address: string): number[] {
  // Without the zone of a local address: «fe80::1%eth0».
  let text = address.split('%')[0];
  // The last two groups may be written as an IPv4 address: «::ffff:203.0.113.7».
  const last = text.slice(text.lastIndexOf(':') + 1);
  if (last.includes('.')) {
    const [a, b, c, d] = last.split('.').map(Number);
    text = `${text.slice(0, -last.length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  // «::» stands for as many groups of zeros as are missing; without it all eight are written.
  const [head, tail = ''] = text.split('::');
  const before = head ? head.split(':') : [];
  const after = tail ? tail.split(':') : [];
  const zeros = Array<string>(8 - before.length - after.length).fill('0');
  return [...before, ...zeros, ...after].map((group) => parseInt(group, 16));
}

/**
 * Counts one more password in a record and says whether it may be checked: nothing comes
 * back from a closed record. The record is closed by the password that reaches the limit,
 * and that one is still checked.
 *
 * One statement, and it runs before the password is looked at: of many attempts sent at
 * the same moment only as many are checked as the limit allows.
 */
async function count(db: BaseDb, login: string, source: string, limit: number, now: number): Promise<{ lockedUntil: number | null } | undefined> {
  const t = loginAttempts;
  // A count that is over: it ended in a closure, or its time has passed.
  const over = sql`(${t.lockedUntil} is not null or ${t.since} <= ${now - WINDOW_MS})`;
  const failures = sql<number>`case when ${over} then 1 else ${t.failures} + 1 end`;
  const [row] = await db
    .insert(t)
    .values({ login, source, failures: 1, since: now, lockedUntil: null })
    .onConflictDoUpdate({
      target: [t.login, t.source],
      set: {
        failures,
        // A record that closes is counted from its closing: the clean-up finds records by
        // `since` and must not come upon this one before it opens (while `SIGN_IN_LOCK_MS` is
        // not longer than `WINDOW_MS`). Nothing else reads `since` of a closed record.
        since: sql`case when ${over} or ${failures} >= ${limit} then ${now} else ${t.since} end`,
        lockedUntil: sql`case when ${failures} >= ${limit} then ${now + SIGN_IN_LOCK_MS} else null end`,
      },
      // A closed record stays as it is: going on trying does not keep it closed longer.
      setWhere: sql`${t.lockedUntil} is null or ${t.lockedUntil} <= ${now}`,
    })
    .returning({ lockedUntil: t.lockedUntil });
  return row;
}

async function closedForEverybody(db: BaseDb, login: string, now: number): Promise<boolean> {
  const [row] = await db
    .select({ lockedUntil: loginAttempts.lockedUntil })
    .from(loginAttempts)
    .where(and(eq(loginAttempts.login, login), eq(loginAttempts.source, EVERYWHERE), gt(loginAttempts.lockedUntil, now)));
  return row !== undefined;
}

/**
 * Checks the login and the password, unless too many wrong passwords were tried for this
 * login lately: then it answers «too many attempts» without looking at the password, the
 * right one included. A login that nobody has is counted like any other, so that the answer
 * does not tell which logins exist.
 */
export async function signIn(db: BaseDb, login: string, password: string, address: string, now = Date.now()): Promise<SignInResult> {
  const normalized = normalizeLogin(login);
  // Fingerprints only: people type their password into the login field by mistake.
  const key = fingerprint(normalized);
  const source = fingerprint(JSON.stringify([normalized, address]));

  // Closed for everybody: nothing is counted, so that trying meanwhile does not close the address as well.
  if (await closedForEverybody(db, key, now)) return CLOSED;
  // The address goes first: what it sends while closed must not use up the count of all
  // addresses, or one address alone could close the login for everybody.
  const here = await count(db, key, source, ADDRESS_LIMIT, now);
  const everywhere = here && (await count(db, key, EVERYWHERE, LOGIN_LIMIT, now));
  if (!here || !everywhere) return CLOSED;

  const user = await authenticate(db, login, password);
  const stale = db
    .delete(loginAttempts)
    .where(and(lte(loginAttempts.since, now - WINDOW_MS), or(isNull(loginAttempts.lockedUntil), lte(loginAttempts.lockedUntil, now))));
  if (!user) {
    await stale;
    return here.lockedUntil !== null || everywhere.lockedUntil !== null ? CLOSED : INVALID;
  }
  // The password was right: the count of this address and of all addresses begins anew.
  // Other addresses keep theirs: a stranger who guessed stays closed where they are.
  await db.batch([
    db.delete(loginAttempts).where(and(eq(loginAttempts.login, key), inArray(loginAttempts.source, [source, EVERYWHERE]))),
    stale,
  ]);
  return { ok: true, user };
}

/**
 * Forgets what was counted for the login at every address. For the moments when somebody who
 * has the right to gives the login a password: sets a new one or creates a host account. The
 * person then signs in at once, unless they are a deactivated employee. Activating an employee
 * again is not such a moment: their password stays the one that was being guessed.
 *
 * With `onlyIf`, nothing is forgotten unless the condition holds in the database: for a
 * request that anybody may send and that is refused under the same condition.
 */
export function forgetSignInAttempts(db: Pick<BaseDb, 'delete'>, login: string, onlyIf?: SQL) {
  return db.delete(loginAttempts).where(and(eq(loginAttempts.login, fingerprint(normalizeLogin(login))), onlyIf));
}
