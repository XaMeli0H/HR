'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { db } from '@/db';
import { failure, parseInput, type ActionResult } from '@/lib/action';
import { authenticate, createSession, destroySession } from '@/lib/auth';
import { createFirstUser } from '@/features/settings/service';
import { userSchema } from '@/features/settings/schema';

const loginSchema = z.object({ login: z.string().trim().min(1), password: z.string().min(1) });

export async function login(form: FormData): Promise<ActionResult<never>> {
  const input = parseInput(loginSchema, form);
  if (!input.ok) return input;
  const user = await authenticate(db, input.data.login, input.data.password);
  if (!user) return { ok: false, error: 'auth.errors.invalidCredentials' };
  await createSession(db, user.id);
  // A host chooses a room first; an employee goes straight to work in their own.
  redirect(user.isHost ? '/rooms' : '/');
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

export async function logout(): Promise<void> {
  await destroySession(db);
  redirect('/login');
}
