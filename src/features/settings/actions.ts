'use server';

import { revalidatePath } from 'next/cache';
import { authedAction } from '@/lib/action';
import { baseCurrencySchema, dutiesSchema, rateSchema, setPasswordSchema, staleDaysSchema, userIdSchema, userSchema } from './schema';
import {
  createUser,
  deactivateUser,
  reactivateUser,
  setBaseCurrency,
  setDuties,
  setPassword,
  setRate,
  setStaleDays,
} from './service';

export const createUserAction = authedAction(userSchema, async (input, _user, db) => {
  await createUser(db, input);
  revalidatePath('/settings');
});

/** The «responsible» choices of the whole room depend on it. */
export const setDutiesAction = authedAction(dutiesSchema, async ({ id, ...duties }, _user, db) => {
  await setDuties(db, id, duties);
  revalidatePath('/', 'layout');
});

export const setBaseCurrencyAction = authedAction(baseCurrencySchema, async ({ currency }, _user, db) => {
  await setBaseCurrency(db, currency);
  revalidatePath('/settings');
});

export const setStaleDaysAction = authedAction(staleDaysSchema, async ({ days }, _user, db) => {
  await setStaleDays(db, days);
  revalidatePath('/settings');
  revalidatePath('/candidates');
});

export const setRateAction = authedAction(rateSchema, async ({ currency, rate }, _user, db) => {
  await setRate(db, currency, rate);
  revalidatePath('/settings');
});

export const setPasswordAction = authedAction(setPasswordSchema, async ({ id, password }, _user, db) => {
  await setPassword(db, id, password);
  revalidatePath('/settings');
});

export const deactivateUserAction = authedAction(userIdSchema, async ({ id }, user, db) => {
  await deactivateUser(db, id, user.id);
  revalidatePath('/', 'layout');
});

export const reactivateUserAction = authedAction(userIdSchema, async ({ id }, _user, db) => {
  await reactivateUser(db, id);
  revalidatePath('/', 'layout');
});
