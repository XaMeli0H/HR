import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { passwordLinks, users } from '@/db/schema';
import { authenticate, findSessionUser, insertSession } from '@/lib/auth';
import { appUrl, sendMail } from '@/lib/mail';
import { addTestRoom, createTestDb } from '@/test/db';
import { createRoomSchema } from '@/features/rooms/schema';
import { acceptLink, canManageStaff, createInvited, findLink, issueLink, LINK_MS, requestReset, requireInvited, RESET_PAUSE_MS, setOwner } from './invites';
import { createHost, createUser, deactivateUser, listUsers, setPassword } from './service';

const person = { email: 'Ana@Example.com', name: 'Ana' };

describe('invitations', () => {
  it('lets the person set a password once and sign in with the address', async () => {
    const db = await createTestDb();
    const ana = await createInvited(db, { ...person, isOwner: true, isSales: true });
    expect(await listUsers(db)).toMatchObject([{ login: 'ana@example.com', invited: true, isOwner: true, isSales: true }]);
    expect(await authenticate(db, 'ana@example.com', 'invited')).toBeNull();

    const token = await issueLink(db, ana.id, 'invite');
    expect(await db.select().from(passwordLinks).where(eq(passwordLinks.id, token))).toEqual([]);
    expect(await findLink(db, token)).toMatchObject({ login: 'ana@example.com', roomName: 'Test room' });
    await expect(acceptLink(db, token, 'short')).rejects.toMatchObject({ key: 'auth.errors.passwordTooShort' });

    expect(await acceptLink(db, token, 'long enough')).toBe(ana.id);
    expect(await authenticate(db, 'ANA@example.com', 'long enough')).toMatchObject({ id: ana.id, isHost: false });
    expect((await listUsers(db))[0].invited).toBe(false);
    await expect(acceptLink(db, token, 'another one')).rejects.toMatchObject({ key: 'auth.errors.linkInvalid' });
    await expect(requireInvited(db, ana.id)).rejects.toMatchObject({ key: 'settings.errors.notInvited' });
  });

  it('refuses expired, replaced and cancelled links', async () => {
    const db = await createTestDb();
    const other = await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' });
    const ana = await createInvited(db, person);
    const old = await issueLink(db, ana.id, 'invite', Date.now() - LINK_MS.invite - 1);
    expect(await findLink(db, old)).toBeNull();
    const first = await issueLink(db, ana.id, 'invite');
    const second = await issueLink(db, ana.id, 'invite');
    expect(await findLink(db, first)).toBeNull();
    await setPassword(db, ana.id, 'given by hand');
    expect(await findLink(db, second)).toBeNull();
    const third = await issueLink(db, ana.id, 'invite');
    await deactivateUser(db, ana.id, other.id);
    await expect(acceptLink(db, third, 'long enough')).rejects.toMatchObject({ key: 'auth.errors.linkInvalid' });
  });

  it('refuses an address that is taken, in any room', async () => {
    const db = await createTestDb();
    await createInvited(db, person);
    const room2 = await addTestRoom(db, 'Other');
    await expect(createInvited(room2, person)).rejects.toMatchObject({ key: 'settings.errors.emailTaken' });
  });
});

describe('forgotten password', () => {
  it('gives a link to an employee only, not too often, and ends the open sessions', async () => {
    const db = await createTestDb();
    await createHost(db, { login: 'host@example.com', name: 'Host', password: 'password1' });
    const ana = await createInvited(db, person);
    const session = await insertSession(db, ana.id);
    expect(await requestReset(db, 'nobody@example.com')).toBeNull();
    expect(await requestReset(db, 'host@example.com')).toBeNull();

    const now = Date.now();
    const reset = await requestReset(db, 'ANA@example.com', now);
    expect(await requestReset(db, 'ana@example.com', now + 1000)).toBeNull();
    expect(await requestReset(db, 'ana@example.com', now + RESET_PAUSE_MS + 1)).not.toBeNull();
    expect(await findLink(db, reset!.token)).toBeNull();

    const last = await requestReset(db, 'ana@example.com', now + 2 * RESET_PAUSE_MS + 2);
    await acceptLink(db, last!.token, 'long enough');
    expect(await findSessionUser(db, session)).toBeNull();
  });
});

describe('who manages employees', () => {
  it('is the owner of this room and any host', async () => {
    const db = await createTestDb();
    const room2 = await addTestRoom(db, 'Other');
    const ana = await createInvited(db, person);
    const as = { id: ana.id, isHost: false };
    expect(await canManageStaff(db, as)).toBe(false);
    await expect(setOwner(room2, ana.id, true)).rejects.toMatchObject({ key: 'settings.errors.userNotFound' });
    await setOwner(db, ana.id, true);
    expect(await canManageStaff(db, as)).toBe(true);
    expect(await canManageStaff(room2, as)).toBe(false);
    expect(await canManageStaff(room2, { id: 999, isHost: true })).toBe(true);
    await db.update(users).set({ disabledAt: 1 }).where(eq(users.id, ana.id));
    expect(await canManageStaff(db, as)).toBe(false);
  });
});

describe('room form', () => {
  it('takes the owner only with both a name and an address', () => {
    expect(createRoomSchema.safeParse({ name: 'A', ownerName: '', ownerEmail: '' }).success).toBe(true);
    expect(createRoomSchema.safeParse({ name: 'A', ownerName: 'Ana', ownerEmail: ' Ana@Example.com ' })).toMatchObject({ data: { ownerEmail: 'ana@example.com' } });
    expect(createRoomSchema.safeParse({ name: 'A', ownerName: 'Ana', ownerEmail: '' }).success).toBe(false);
    expect(createRoomSchema.safeParse({ name: 'A', ownerName: '', ownerEmail: 'ana@example.com' }).success).toBe(false);
    expect(createRoomSchema.safeParse({ name: 'A', ownerName: 'Ana', ownerEmail: 'nonsense' }).success).toBe(false);
  });
});

describe('letters', () => {
  const letter = { to: 'ana@example.com', subject: 'S', text: 'T', html: '<p>T</p>' };
  const env = { RESEND_API_KEY: 'test-key', HR_MAIL_FROM: 'HR <hr@example.com>' };

  it('sends through the service and reports a refusal without throwing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ok = vi.fn(async () => new Response('{}', { status: 200 }));
    expect(await sendMail(letter, env, ok as unknown as typeof fetch)).toBe(true);
    const [, init] = ok.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({ from: env.HR_MAIL_FROM, to: ['ana@example.com'] });
    expect(await sendMail(letter, env, (async () => new Response('no', { status: 403 })) as typeof fetch)).toBe(false);
    expect(await sendMail(letter, env, (async () => Promise.reject(new Error('down'))) as typeof fetch)).toBe(false);
    expect(await sendMail(letter, {}, ok as unknown as typeof fetch)).toBe(false);
    expect(ok).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });

  it('builds links from the settings of the installation', () => {
    expect(appUrl({ HR_APP_URL: 'https://hr.example.com/' })).toBe('https://hr.example.com');
    expect(appUrl({ VERCEL: '1', VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'hr.vercel.app', VERCEL_URL: 'x.vercel.app' })).toBe('https://hr.vercel.app');
    expect(appUrl({ VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_URL: 'x.vercel.app' })).toBe('https://x.vercel.app');
    expect(appUrl({ PORT: '3411' })).toBe('http://localhost:3411');
  });
});
