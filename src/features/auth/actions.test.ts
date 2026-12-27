import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseDb } from '@/db';
import { sessions } from '@/db/schema';
import { createHost, createUser } from '@/features/settings/service';
import { findSessionUser } from '@/lib/auth';
import { SESSION_COOKIE } from '@/lib/auth-cookie';
import { addTestRoom, createBaseTestDb } from '@/test/db';

// Only the request is made up: its X-Forwarded-For header, the mark Next puts on an action it
// passed on from another page, and its cookies. The sign-in, the database (a fresh one in
// memory) and the redirect are the real ones.
const request = vi.hoisted(() => ({
  forwardedFor: null as string | null,
  passedOn: false,
  cookies: new Map<string, string>(),
}));
vi.mock('next/headers', () => ({
  headers: async () => {
    const sent = new Headers();
    if (request.forwardedFor !== null) sent.set('x-forwarded-for', request.forwardedFor);
    if (request.passedOn) sent.set('x-action-forwarded', '1');
    return sent;
  },
  cookies: async () => ({
    get: (name: string) => (request.cookies.has(name) ? { name, value: request.cookies.get(name) } : undefined),
    set: (name: string, value: string) => void request.cookies.set(name, value),
    delete: (name: string) => void request.cookies.delete(name),
  }),
}));

const { login } = await import('./actions');

/** The address Anna herself works from. */
const HOME = '203.0.113.10';
/** Another address: her phone, or somebody else. */
const ELSEWHERE = '198.51.100.20';

const INVALID = { ok: false, error: 'auth.errors.invalidCredentials' };
const CLOSED = { ok: false, error: 'auth.errors.tooManyAttempts' };
const REFUSED = { ok: false, error: 'common.errors.unknown' };

const appDb = globalThis as unknown as { hrDb?: BaseDb };
let base: BaseDb;

beforeEach(async () => {
  // The program is told that a proxy in front of it writes X-Forwarded-For: otherwise it does not read the header.
  vi.stubEnv('HR_TRUST_PROXY', 'true');
  request.forwardedFor = null;
  request.passedOn = false;
  request.cookies.clear();
  base = await createBaseTestDb();
  appDb.hrDb = base;
  await createUser(await addTestRoom(base, 'Room A'), { login: 'anna', name: 'Anna', password: 'password1' });
});

afterEach(() => {
  vi.unstubAllEnvs();
  delete appDb.hrDb;
});

/** Sends the sign-in form; `forwardedFor` is the header as the proxy in front of the program wrote it. */
function send(loginName: string, password: string, forwardedFor: string | null = HOME) {
  request.forwardedFor = forwardedFor;
  const form = new FormData();
  form.set('login', loginName);
  form.set('password', password);
  return login(form);
}

/** Wrong passwords for Anna's login, one after another; returns the answers. */
async function guess(times: number, forwardedFor: string | null = HOME) {
  const answers: unknown[] = [];
  for (let i = 0; i < times; i++) answers.push(await send('anna', `wrong-${i}`, forwardedFor));
  return answers;
}

/** A successful sign-in ends in Next's redirect: an error that carries where the visitor goes. */
const redirectTo = (path: string) => ({ digest: expect.stringMatching(new RegExp(`^NEXT_REDIRECT;[^;]*;${path};`)) });

const sessionCount = async () => (await base.select({ id: sessions.id }).from(sessions)).length;

/** Whose session the cookie of the visitor opens; null when it opens none. */
const signedIn = () => findSessionUser(base, request.cookies.get(SESSION_COOKIE) ?? '');

describe('login', () => {
  it('signs an employee in and sends them to work', async () => {
    await expect(send('anna', 'password1')).rejects.toMatchObject(redirectTo('/'));
    expect(await sessionCount()).toBe(1);
    expect(await signedIn()).toMatchObject({ login: 'anna', isHost: false });
  });

  it('signs a host in and sends them to the rooms', async () => {
    await createHost(base, { login: 'host', name: 'Host', password: 'password1' });
    await expect(send('host', 'password1')).rejects.toMatchObject(redirectTo('/rooms'));
    expect(await signedIn()).toMatchObject({ login: 'host', isHost: true });
  });

  it('answers a wrong password with the usual message and starts no session', async () => {
    expect(await send('anna', 'wrong')).toEqual(INVALID);
    expect(await sessionCount()).toBe(0);
    expect(request.cookies.size).toBe(0);
  });

  it('closes sign-in at the fifth wrong password from one address', async () => {
    expect(await guess(5)).toEqual([INVALID, INVALID, INVALID, INVALID, CLOSED]);
  });

  it('refuses the right password from the address that is closed and starts no session', async () => {
    await guess(5);
    expect(await send('anna', 'password1')).toEqual(CLOSED);
    expect(await sessionCount()).toBe(0);
    expect(request.cookies.size).toBe(0);
  });

  it('still signs the person in from another address', async () => {
    await guess(5);
    await expect(send('anna', 'password1', ELSEWHERE)).rejects.toMatchObject(redirectTo('/'));
    expect(await sessionCount()).toBe(1);
  });

  it('takes the last address of X-Forwarded-For for the address of the visitor', async () => {
    await guess(5, `10.0.0.1, ${HOME}`);
    // What stands before the last address is whatever the visitor chose to send.
    expect(await send('anna', 'password1', `10.0.0.2, ${HOME}`)).toEqual(CLOSED);
    await expect(send('anna', 'password1', `${HOME}, ${ELSEWHERE}`)).rejects.toMatchObject(redirectTo('/'));
  });

  it('counts everybody whose address is not known as one address', async () => {
    expect(await guess(5, null)).toEqual([INVALID, INVALID, INVALID, INVALID, CLOSED]);
    expect(await send('anna', 'password1', null)).toEqual(CLOSED);
  });

  it('counts the addresses of one IPv6 network as one address', async () => {
    for (let i = 1; i <= 5; i++) await send('anna', `wrong-${i}`, `2001:db8:1:2::${i}`);
    expect(await send('anna', 'password1', '2001:db8:1:2:ffff::9')).toEqual(CLOSED);
    await expect(send('anna', 'password1', '2001:db8:1:3::1')).rejects.toMatchObject(redirectTo('/'));
  });

  it('counts all visitors as one address where no proxy is known to write the header', async () => {
    vi.stubEnv('HR_TRUST_PROXY', '');
    vi.stubEnv('VERCEL', '');
    // A new address in the header for every password: whoever guesses writes it themselves.
    for (let i = 1; i <= 5; i++) await send('anna', `wrong-${i}`, `198.51.100.${i}`);
    expect(await send('anna', 'password1', HOME)).toEqual(CLOSED);
  });

  // Asked of a page that has no code for it, an action is passed on by Next in a request of its
  // own, which may carry the address of the program instead of the visitor's. The sign-in form
  // asks its own page, so what was passed on did not come from the form.
  it('refuses a sign-in that was passed on from another page, even with the right password', async () => {
    request.passedOn = true;
    expect(await send('anna', 'password1')).toEqual(REFUSED);
    expect(await sessionCount()).toBe(0);
    expect(request.cookies.size).toBe(0);
  });

  it('counts nothing for a sign-in that was passed on', async () => {
    request.passedOn = true;
    expect(await guess(5)).toEqual([REFUSED, REFUSED, REFUSED, REFUSED, REFUSED]);
    request.passedOn = false;
    await expect(send('anna', 'password1')).rejects.toMatchObject(redirectTo('/'));
  });
});
