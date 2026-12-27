import { randomBytes } from 'node:crypto';
import { and, eq, gt, isNotNull, isNull } from 'drizzle-orm';
import type { BaseDb, Db } from '@/db';
import { passwordLinks, rooms, sessions, users } from '@/db/schema';
import { AppError } from '@/lib/action';
import { hashPassword, hashToken, normalizeLogin, userColumns, type SessionUser, type User } from '@/lib/auth';
import { forgetSignInAttempts } from '@/lib/sign-in';
import type { Duty } from './people';
import { INVITED, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from './service';

/**
 * People are invited by e-mail: the address is their login, and they set their own password
 * by a one-time link. Only the hash of a link is stored, as with sessions.
 */

export type LinkKind = 'invite' | 'reset';
export const LINK_MS: Record<LinkKind, number> = { invite: 7 * 86_400_000, reset: 3_600_000 };
/** «Forgot password» sends at most one letter to a person in this time. */
export const RESET_PAUSE_MS = 2 * 60_000;

/** The room's owner and any host manage its employees; everybody else only works in the room. */
export async function canManageStaff(db: Db, user: Pick<SessionUser, 'id' | 'isHost'>): Promise<boolean> {
  if (user.isHost) return true;
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, user.id), eq(users.roomId, db.roomId), eq(users.isOwner, true), isNull(users.disabledAt)));
  return row !== undefined;
}

export async function assertManagesStaff(db: Db, user: Pick<SessionUser, 'id' | 'isHost'>): Promise<void> {
  if (!(await canManageStaff(db, user))) throw new AppError('settings.errors.ownerOnly');
}

export async function assertEmailFree(db: BaseDb, email: string, field = 'email'): Promise<void> {
  const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.login, normalizeLogin(email)));
  if (taken) throw new AppError('settings.errors.emailTaken', field);
}

/** Adds an employee who has no password yet. */
export async function createInvited(
  db: Db,
  input: { email: string; name: string; isOwner?: boolean } & Partial<Record<Duty, boolean>>,
): Promise<User> {
  await assertEmailFree(db, input.email);
  const [user] = await db
    .insert(users)
    .values({
      login: normalizeLogin(input.email),
      name: input.name.trim(),
      passwordHash: INVITED,
      roomId: db.roomId,
      isOwner: input.isOwner ?? false,
      isSales: input.isSales ?? false,
      isRecruiter: input.isRecruiter ?? false,
    })
    .returning(userColumns);
  return user;
}

/** Names or dismisses an owner of the room. */
export async function setOwner(db: Db, userId: number, isOwner: boolean): Promise<void> {
  const updated = await db
    .update(users)
    .set({ isOwner })
    .where(and(eq(users.id, userId), eq(users.roomId, db.roomId)))
    .returning({ id: users.id });
  if (updated.length === 0) throw new AppError('settings.errors.userNotFound');
}

/** Makes a link of the person, replacing their earlier one of the same kind; returns its token. */
export async function issueLink(db: BaseDb, userId: number, kind: LinkKind, now = Date.now()): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await db.batch([
    db.delete(passwordLinks).where(and(eq(passwordLinks.userId, userId), eq(passwordLinks.kind, kind))),
    db.insert(passwordLinks).values({ id: hashToken(token), userId, kind, createdAt: now, expiresAt: now + LINK_MS[kind] }),
  ]);
  return token;
}

/** An employee of this room who was invited and has not set a password yet. */
export async function requireInvited(db: Db, userId: number): Promise<User> {
  const [row] = await db
    .select(userColumns)
    .from(users)
    .where(and(eq(users.id, userId), eq(users.roomId, db.roomId), eq(users.passwordHash, INVITED), isNull(users.disabledAt)));
  if (!row) throw new AppError('settings.errors.notInvited');
  return row;
}

/**
 * «Forgot password»: a link for the active employee with this address, or null when there is
 * nobody or a letter went out a moment ago. Hosts are left out: they open every room.
 */
export async function requestReset(db: BaseDb, email: string, now = Date.now()): Promise<{ user: User; token: string } | null> {
  const login = normalizeLogin(email);
  if (!login.includes('@')) return null;
  const [user] = await db
    .select(userColumns)
    .from(users)
    .where(and(eq(users.login, login), isNotNull(users.roomId), isNull(users.disabledAt)));
  if (!user) return null;
  const [recent] = await db
    .select({ id: passwordLinks.id })
    .from(passwordLinks)
    .where(and(eq(passwordLinks.userId, user.id), eq(passwordLinks.kind, 'reset'), gt(passwordLinks.createdAt, now - RESET_PAUSE_MS)));
  if (recent) return null;
  return { user, token: await issueLink(db, user.id, 'reset', now) };
}

/** Whose link this is, while it works; null for a used, expired or unknown one. */
export async function findLink(db: BaseDb, token: string, now = Date.now()): Promise<(User & { roomName: string }) | null> {
  const [row] = await db
    .select({ ...userColumns, roomName: rooms.name })
    .from(passwordLinks)
    .innerJoin(users, eq(users.id, passwordLinks.userId))
    .innerJoin(rooms, eq(rooms.id, users.roomId))
    .where(and(eq(passwordLinks.id, hashToken(token)), gt(passwordLinks.expiresAt, now), isNull(users.disabledAt)));
  return row ?? null;
}

/** Sets the password by a link: the link works once, and all sessions of the person end. */
export async function acceptLink(db: BaseDb, token: string, password: string, now = Date.now()): Promise<number> {
  if (password.length < PASSWORD_MIN_LENGTH) throw new AppError('auth.errors.passwordTooShort', 'password');
  if (password.length > PASSWORD_MAX_LENGTH) throw new AppError('common.errors.invalid', 'password');
  if (!(await findLink(db, token, now))) throw new AppError('auth.errors.linkInvalid');
  const passwordHash = await hashPassword(password);
  return db.transaction(async (tx) => {
    const [link] = await tx
      .delete(passwordLinks)
      .where(and(eq(passwordLinks.id, hashToken(token)), gt(passwordLinks.expiresAt, now)))
      .returning({ userId: passwordLinks.userId });
    if (!link) throw new AppError('auth.errors.linkInvalid');
    const [user] = await tx
      .update(users)
      .set({ passwordHash })
      .where(and(eq(users.id, link.userId), isNull(users.disabledAt)))
      .returning({ login: users.login });
    if (!user) throw new AppError('auth.errors.linkInvalid');
    await tx.delete(sessions).where(eq(sessions.userId, link.userId));
    await tx.delete(passwordLinks).where(eq(passwordLinks.userId, link.userId));
    // Sign-in may be closed after wrong passwords; with the new one the person signs in at once.
    await forgetSignInAttempts(tx, user.login);
    return link.userId;
  });
}
