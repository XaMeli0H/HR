import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const currentUser = vi.hoisted(() => ({ value: null as null | { id: number; login: string; name: string } }));
vi.mock('./auth', () => ({ getCurrentUser: async () => currentUser.value }));

const { AppError, authedAction, parseInput } = await import('./action');

const schema = z.object({ name: z.string().trim().min(1), count: z.coerce.number().int() });

describe('authedAction', () => {
  it('refuses without a signed-in user and does not call fn', async () => {
    currentUser.value = null;
    const fn = vi.fn();
    const result = await authedAction(schema, fn)({ name: 'x', count: 1 });
    expect(result).toEqual({ ok: false, error: 'common.errors.unauthorized' });
    expect(fn).not.toHaveBeenCalled();
  });

  it('returns field errors for invalid input', async () => {
    currentUser.value = { id: 1, login: 'a', name: 'A' };
    const fn = vi.fn();
    const result = await authedAction(schema, fn)({ name: ' ', count: 'x' });
    expect(result).toEqual({
      ok: false,
      error: 'common.errors.invalid',
      fieldErrors: { name: 'common.errors.required', count: 'common.errors.invalid' },
    });
    expect(fn).not.toHaveBeenCalled();
  });

  it('parses FormData and passes the user to fn', async () => {
    const user = { id: 1, login: 'a', name: 'A' };
    currentUser.value = user;
    const form = new FormData();
    form.set('name', ' Bob ');
    form.set('count', '3');
    const result = await authedAction(schema, async (input, u) => ({ input, u }))(form);
    expect(result).toEqual({ ok: true, data: { input: { name: 'Bob', count: 3 }, u: user } });
  });

  it('turns AppError into an error key', async () => {
    currentUser.value = { id: 1, login: 'a', name: 'A' };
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
