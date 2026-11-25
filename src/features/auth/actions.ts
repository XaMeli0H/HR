'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { db } from '@/db';
import { failure, parseInput, type ActionResult } from '@/lib/action';
import { authenticate, createSession, destroySession } from '@/lib/auth';
import { createUser, hasUsers } from '@/features/settings/service';
import { userSchema } from '@/features/settings/schema';

const loginSchema = z.object({ login: z.string().trim().min(1), password: z.string().min(1) });

export async function login(form: FormData): Promise<ActionResult<never>> {
  const input = parseInput(loginSchema, form);
  if (!input.ok) return input;
  const user = await authenticate(db, input.data.login, input.data.password);
  if (!user) return { ok: false, error: 'auth.errors.invalidCredentials' };
  await createSession(db, user.id);
  redirect('/');
}

/** Creates the very first user and signs them in; refused once any user exists. */
export async function setup(form: FormData): Promise<ActionResult<never>> {
  const input = parseInput(userSchema, form);
  if (!input.ok) return input;
  if (await hasUsers(db)) return { ok: false, error: 'auth.errors.alreadySetUp' };
  try {
    const user = await createUser(db, input.data);
    await createSession(db, user.id);
  } catch (error) {
    return failure(error);
  }
  redirect('/');
}

export async function logout(): Promise<void> {
  await destroySession(db);
  redirect('/login');
}
