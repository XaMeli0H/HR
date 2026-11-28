import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { Db } from '@/db';
import type { SessionUser } from './auth';

type Session = { user: SessionUser; room: { id: number; name: string }; db: Db };

const state = vi.hoisted(() => ({
  session: null as unknown,
  user: null as unknown,
}));
vi.mock('./room', () => ({ sessionRoom: async () => state.session }));
vi.mock('./auth', () => ({ getCurrentUser: async () => state.user }));

const { AppError, authedAction, hostAction, parseInput } = await import('./action');

const employee: SessionUser = { id: 1, login: 'a', name: 'A', isHost: false, roomId: 5, roomName: 'Room' };
const host: SessionUser = { id: 2, login: 'h', name: 'H', isHost: true, roomId: null, roomName: null };
const roomDb = { roomId: 5 } as unknown as Db;
const setSession = (user: SessionUser | null) => {
  state.session = user && ({ user, room: { id: 5, name: 'Room' }, db: roomDb } satisfies Session);
};

const schema = z.object({ name: z.string().trim().min(1), count: z.coerce.number().int() });

describe('authedAction', () => {
  it('refuses without a signed-in user and does not call fn', async () => {
    setSession(null);
    const fn = vi.fn();
    const result = await authedAction(schema, fn)({ name: 'x', count: 1 });
    expect(result).toEqual({ ok: false, error: 'common.errors.unauthorized' });
    expect(fn).not.toHaveBeenCalled();
  });

  it('returns field errors for invalid input', async () => {
    setSession(employee);
    const fn = vi.fn();
    const result = await authedAction(schema, fn)({ name: ' ', count: 'x' });
    expect(result).toEqual({
      ok: false,
      error: 'common.errors.invalid',
      fieldErrors: { name: 'common.errors.required', count: 'common.errors.invalid' },
    });
    expect(fn).not.toHaveBeenCalled();
  });

  it('parses FormData and passes the user and the room database to fn', async () => {
    setSession(employee);
    const form = new FormData();
    form.set('name', ' Bob ');
    form.set('count', '3');
    const result = await authedAction(schema, async (input, u, d) => ({ input, u, d }))(form);
    expect(result).toEqual({ ok: true, data: { input: { name: 'Bob', count: 3 }, u: employee, d: roomDb } });
  });

  it('turns AppError into an error key', async () => {
    setSession(employee);
    const result = await authedAction(schema, async () => {
      throw new AppError('settings.errors.loginTaken', 'login');
    })({ name: 'x', count: 1 });
    expect(result).toEqual({
      ok: false,
      error: 'settings.errors.loginTaken',
      fieldErrors: { login: 'settings.errors.loginTaken' },
    });
  });
});

describe('authedAction and the room of the page', () => {
  it('refuses a form shown for another room (the host entered another one in another tab)', async () => {
    setSession(employee);
    const fn = vi.fn();
    const form = new FormData();
    form.set('name', 'Bob');
    form.set('count', '1');
    form.set('__room', '7');
    expect(await authedAction(schema, fn)(form)).toEqual({ ok: false, error: 'rooms.errors.switched' });
    expect(await authedAction(schema, fn)({ name: 'Bob', count: 1, __room: 7 })).toEqual({ ok: false, error: 'rooms.errors.switched' });
    expect(fn).not.toHaveBeenCalled();
  });

  it('runs a form of the same room, and input that names no room', async () => {
    setSession(employee);
    const fn = vi.fn(async (input: unknown) => input);
    const form = new FormData();
    form.set('name', 'Bob');
    form.set('count', '1');
    form.set('__room', '5');
    // The field is not part of the input fn gets.
    expect(await authedAction(schema, fn)(form)).toEqual({ ok: true, data: { name: 'Bob', count: 1 } });
    expect(await authedAction(schema, fn)({ name: 'Bob', count: 2 })).toEqual({ ok: true, data: { name: 'Bob', count: 2 } });
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('hostAction', () => {
  it('refuses without a signed-in user and does not call fn', async () => {
    state.user = null;
    const fn = vi.fn();
    expect(await hostAction(schema, fn)({ name: 'x', count: 1 })).toEqual({
      ok: false,
      error: 'common.errors.unauthorized',
    });
    expect(fn).not.toHaveBeenCalled();
  });

  it('refuses an employee of a room and does not call fn', async () => {
    state.user = employee;
    const fn = vi.fn();
    expect(await hostAction(schema, fn)({ name: 'x', count: 1 })).toEqual({
      ok: false,
      error: 'common.errors.unauthorized',
    });
    expect(fn).not.toHaveBeenCalled();
  });

  it('calls fn with the parsed input and the host', async () => {
    state.user = host;
    const result = await hostAction(schema, async (input, h) => ({ input, h }))({ name: ' Bob ', count: '3' });
    expect(result).toEqual({ ok: true, data: { input: { name: 'Bob', count: 3 }, h: host } });
  });

  it('returns field errors and turns AppError into an error key', async () => {
    state.user = host;
    expect(await hostAction(schema, vi.fn())({ name: ' ', count: 1 })).toMatchObject({
      ok: false,
      fieldErrors: { name: 'common.errors.required' },
    });
    const result = await hostAction(schema, async () => {
      throw new AppError('rooms.errors.nameTaken', 'name');
    })({ name: 'x', count: 1 });
    expect(result).toEqual({
      ok: false,
      error: 'rooms.errors.nameTaken',
      fieldErrors: { name: 'rooms.errors.nameTaken' },
    });
  });
});

describe('parseInput', () => {
  it('uses a message key given in the schema as the field error', () => {
    const withKey = z.object({ password: z.string().min(8, 'auth.errors.passwordTooShort') });
    expect(parseInput(withKey, { password: 'short' })).toEqual({
      ok: false,
      error: 'common.errors.invalid',
      fieldErrors: { password: 'auth.errors.passwordTooShort' },
    });
    expect(parseInput(withKey, { password: 'long enough' })).toEqual({
      ok: true,
      data: { password: 'long enough' },
    });
  });
});
