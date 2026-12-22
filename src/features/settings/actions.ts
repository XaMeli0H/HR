'use server';

import { revalidatePath } from 'next/cache';
import { AppError, authedAction } from '@/lib/action';
import { baseCurrencySchema, dutiesSchema, inviteSchema, ownerSchema, rateSchema, setPasswordSchema, staleDaysSchema, userIdSchema } from './schema';
import { assertManagesStaff, createInvited, issueLink, requireInvited, setOwner } from './invites';
import { sendLink } from './inviteMail';
import {
  deactivateUser,
  reactivateUser,
  setBaseCurrency,
  setDuties,
  setPassword,
  setRate,
  setStaleDays,
} from './service';

export const inviteUserAction = authedAction(inviteSchema, async (input, user, db) => {
  await assertManagesStaff(db, user);
  const invited = await createInvited(db, input);
  const token = await issueLink(db, invited.id, 'invite');
  revalidatePath('/', 'layout');
  return sendLink('invite', { email: invited.login, name: invited.name }, token);
});

/** A new letter for somebody who has not set a password yet; the earlier link stops working. */
export const inviteAgainAction = authedAction(userIdSchema, async ({ id }, user, db) => {
  await assertManagesStaff(db, user);
  const invited = await requireInvited(db, id);
  return sendLink('invite', { email: invited.login, name: invited.name }, await issueLink(db, id, 'invite'));
});

/** Only a host names the owners of a room. */
export const setOwnerAction = authedAction(ownerSchema, async ({ id, isOwner }, user, db) => {
  if (!user.isHost) throw new AppError('common.errors.unauthorized');
  await setOwner(db, id, isOwner);
  revalidatePath('/settings');
});

/** The «responsible» choices of the whole room depend on it. */
export const setDutiesAction = authedAction(dutiesSchema, async ({ id, ...duties }, user, db) => {
  await assertManagesStaff(db, user);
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

export const setPasswordAction = authedAction(setPasswordSchema, async ({ id, password }, user, db) => {
  // Everybody may change their own password.
  if (id !== user.id) await assertManagesStaff(db, user);
  await setPassword(db, id, password);
  revalidatePath('/settings');
});

export const deactivateUserAction = authedAction(userIdSchema, async ({ id }, user, db) => {
  await assertManagesStaff(db, user);
  await deactivateUser(db, id, user.id);
  revalidatePath('/', 'layout');
});

export const reactivateUserAction = authedAction(userIdSchema, async ({ id }, user, db) => {
  await assertManagesStaff(db, user);
  await reactivateUser(db, id);
  revalidatePath('/', 'layout');
});
