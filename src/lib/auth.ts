import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { db as appDb, type Db } from '@/db';
import { sessions, users } from '@/db/schema';
import { SESSION_COOKIE } from './auth-cookie';

export type User = { id: number; login: string; name: string };

const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 86_400_000;
const KEY_LENGTH = 64;

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

/** Stored as `scrypt$<salt hex>$<hash hex>`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, KEY_LENGTH);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  if (expected.length !== KEY_LENGTH) return false;
  const actual = await scryptAsync(password, Buffer.from(saltHex, 'hex'), KEY_LENGTH);
  return timingSafeEqual(actual, expected);
}

export const userColumns = { id: users.id, login: users.login, name: users.name };

export function normalizeLogin(login: string): string {
  return login.trim().toLowerCase();
}

/**
 * Returns the user when login and password match and the user is not
 * deactivated, otherwise null (the caller shows one generic error for all cases).
 */
export async function authenticate(db: Db, login: string, password: string): Promise<User | null> {
  const [row] = await db.select().from(users).where(eq(users.login, normalizeLogin(login)));
  if (!row || !(await verifyPassword(password, row.passwordHash))) return null;
  if (row.disabledAt !== null) return null;
  return { id: row.id, login: row.login, name: row.name };
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Stores a new session for the user and returns its token (for the cookie). */
export async function insertSession(
  db: Db,
  userId: number,
  expiresAt = Date.now() + SESSION_MS,
): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await db.insert(sessions).values({ id: hashToken(token), userId, expiresAt });
  return token;
}

/** The user of a live session token; null for an unknown, expired or deactivated one. */
export async function findSessionUser(db: Db, token: string): Promise<User | null> {
  const [row] = await db
    .select(userColumns)
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(eq(sessions.id, hashToken(token)), gt(sessions.expiresAt, Date.now()), isNull(users.disabledAt)),
    );
  return row ?? null;
}

/** Starts a session for the user and sets the session cookie (server action only). */
export async function createSession(db: Db, userId: number): Promise<void> {
  const expiresAt = Date.now() + SESSION_MS;
  const token = await insertSession(db, userId, expiresAt);
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    // Secure by default in production (`next start`), off in development. For a production
    // run over plain HTTP set HR_COOKIE_SECURE=false, otherwise sign-in loops there.
    secure: process.env.NODE_ENV === 'production' && process.env.HR_COOKIE_SECURE !== 'false',
    path: '/',
    expires: new Date(expiresAt),
  });
}

/** Ends the current session and clears the cookie (server action only). */
export async function destroySession(db: Db): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) await db.delete(sessions).where(eq(sessions.id, hashToken(token)));
  store.delete(SESSION_COOKIE);
}

/** The signed-in user of the current request, or null. */
export const getCurrentUser = cache(async (): Promise<User | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return findSessionUser(appDb, token);
});

/** The signed-in user; redirects to /login when there is none. */
export async function requireUser(): Promise<User> {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  return user;
}
