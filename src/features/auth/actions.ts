'use server';

import { headers } from 'next/headers';
import { after } from 'next/server';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { db } from '@/db';
import { failure, parseInput, type ActionResult } from '@/lib/action';
import { createSession, destroySession } from '@/lib/auth';
import { addressOf, signIn } from '@/lib/sign-in';
import { createFirstUser } from '@/features/settings/service';
import { acceptLink, requestReset } from '@/features/settings/invites';
import { sendLink } from '@/features/settings/inviteMail';
import { email, userSchema } from '@/features/settings/schema';

const loginSchema = z.object({ login: z.string().trim().min(1), password: z.string().min(1) });

export async function login(form: FormData): Promise<ActionResult<never>> {
  const input = parseInput(loginSchema, form);
  if (!input.ok) return input;
  const request = await headers();
  // Asked of a page that has no code for it, an action is passed on by Next in a request of
  // its own, which may carry the address of the program instead of the visitor's: the count
  // of an address would then be no limit. The sign-in form asks its own page, so what was
  // passed on is not from the form and is answered before the password is looked at.
  if (request.has('x-action-forwarded')) return { ok: false, error: 'common.errors.unknown' };
  const address = addressOf(request.get('x-forwarded-for'));
  const result = await signIn(db, input.data.login, input.data.password, address);
  if (!result.ok) return result;
  await createSession(db, result.user.id);
  // A host chooses a room first; an employee goes straight to work in their own.
  redirect(result.user.isHost ? '/rooms' : '/');
}

/** Creates the very first user, the host, and signs them in; refused once any user exists. */
export async function setup(form: FormData): Promise<ActionResult<never>> {
  const input = parseInput(userSchema, form);
  if (!input.ok) return input;
  try {
    const user = await createFirstUser(db, input.data);
    await createSession(db, user.id);
  } catch (error) {
    return failure(error);
  }
  redirect('/rooms');
}

/**
 * «Forgot password»: answers the same whether or not there is such an account, and at the
 * same speed (the letter goes out after the answer).
 */
export async function forgot(form: FormData): Promise<ActionResult<null>> {
  const input = parseInput(z.object({ email }), form);
  if (!input.ok) return input;
  try {
    const reset = await requestReset(db, input.data.email);
    if (reset) {
      const { user, token } = reset;
      after(async () => {
        await sendLink('reset', { email: user.login, name: user.name }, token);
      });
    }
    return { ok: true, data: null };
  } catch (error) {
    return failure(error);
  }
}

/** Sets the password by a link from a letter and signs the person in. */
export async function setPasswordByLink(form: FormData): Promise<ActionResult<never>> {
  const input = parseInput(z.object({ token: z.string().min(1).max(200), password: z.string().min(8, 'auth.errors.passwordTooShort').max(256) }), form);
  if (!input.ok) return input;
  try {
    await createSession(db, await acceptLink(db, input.data.token, input.data.password));
  } catch (error) {
    return failure(error);
  }
  redirect('/');
}

export async function logout(): Promise<void> {
  await destroySession(db);
  redirect('/login');
}
