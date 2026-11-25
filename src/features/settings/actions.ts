'use server';

import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { authedAction } from '@/lib/action';
import { baseCurrencySchema, rateSchema, setPasswordSchema, userIdSchema, userSchema } from './schema';
import {
  createUser,
  deactivateUser,
  reactivateUser,
  setBaseCurrency,
  setPassword,
  setRate,
} from './service';

export const createUserAction = authedAction(userSchema, async (input) => {
  await createUser(db, input);
  revalidatePath('/settings');
});

export const setBaseCurrencyAction = authedAction(baseCurrencySchema, async ({ currency }) => {
  await setBaseCurrency(db, currency);
  revalidatePath('/settings');
});

export const setRateAction = authedAction(rateSchema, async ({ currency, rate }) => {
  await setRate(db, currency, rate);
  revalidatePath('/settings');
});

export const setPasswordAction = authedAction(setPasswordSchema, async ({ id, password }) => {
  await setPassword(db, id, password);
  revalidatePath('/settings');
});

export const deactivateUserAction = authedAction(userIdSchema, async ({ id }, user) => {
  await deactivateUser(db, id, user.id);
  revalidatePath('/', 'layout');
});

export const reactivateUserAction = authedAction(userIdSchema, async ({ id }) => {
  await reactivateUser(db, id);
  revalidatePath('/', 'layout');
});
