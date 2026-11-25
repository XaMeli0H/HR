'use server';

import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { authedAction } from '@/lib/action';
import { baseCurrencySchema, rateSchema, userSchema } from './schema';
import { createUser, setBaseCurrency, setRate } from './service';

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
