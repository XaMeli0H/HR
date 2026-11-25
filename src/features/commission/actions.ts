'use server';

import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { authedAction } from '@/lib/action';
import { monthOf, today } from '@/lib/dates';
import { generateSchema, idSchema, markReceivedSchema, updateAccrualSchema } from './schema';
import { generateAccruals, generateAllAccruals, markReceived, unmarkReceived, updateAccrual } from './service';

/** Accruals show on the candidate card and the commission page. */
function revalidateCommission() {
  revalidatePath('/candidates', 'layout');
  revalidatePath('/commission');
}

/** Creates the missing accruals up to the current month; returns how many were added. */
export const generateAccrualsAction = authedAction(generateSchema, async ({ placementId }) => {
  const upTo = monthOf(today());
  const count = placementId ? await generateAccruals(db, placementId, upTo) : await generateAllAccruals(db, upTo);
  revalidateCommission();
  return { count };
});

export const updateAccrualAction = authedAction(updateAccrualSchema, async ({ id, base }) => {
  await updateAccrual(db, id, { baseMinor: base });
  revalidateCommission();
});

export const markReceivedAction = authedAction(markReceivedSchema, async ({ id, receivedAt }) => {
  await markReceived(db, id, receivedAt);
  revalidateCommission();
});

export const unmarkReceivedAction = authedAction(idSchema, async ({ id }) => {
  await unmarkReceived(db, id);
  revalidateCommission();
});
