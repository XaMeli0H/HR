'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authedAction } from '@/lib/action';
import { wallTimeToMs } from '@/lib/dates';
import { addInteraction, changeEmployerStatus, deleteInteraction, deleteOffer, updateOfferReaction } from './crm';
import { interactionSchema, offerReactionSchema, statusSchema } from './schema';

const idOnly = z.object({ id: z.coerce.number().int().positive() });

/** Sales data shows on the card, in the list, on the dashboard and in reports. */
function revalidateCrm() {
  revalidatePath('/employers', 'layout');
  revalidatePath('/vacancies', 'layout');
  revalidatePath('/reports');
  revalidatePath('/');
}

export const changeEmployerStatusAction = authedAction(statusSchema, async (input, user, db) => {
  await changeEmployerStatus(db, input, user.id);
  revalidateCrm();
});

export const addInteractionAction = authedAction(interactionSchema, async ({ date, time, ...input }, user, db) => {
  const { id } = await addInteraction(db, { ...input, at: wallTimeToMs(date, time) }, user.id);
  revalidateCrm();
  return { id };
});

export const deleteInteractionAction = authedAction(idOnly, async ({ id }, _user, db) => {
  await deleteInteraction(db, id);
  revalidateCrm();
});

export const updateOfferReactionAction = authedAction(offerReactionSchema, async (input, user, db) => {
  await updateOfferReaction(db, input, user.id);
  revalidateCrm();
});

export const deleteOfferAction = authedAction(idOnly, async ({ id }, _user, db) => {
  await deleteOffer(db, id);
  revalidateCrm();
});
