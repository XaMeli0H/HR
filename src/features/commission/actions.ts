'use server';

import { revalidatePath } from 'next/cache';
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
export const generateAccrualsAction = authedAction(generateSchema, async ({ placementId }, _user, db) => {
  const upTo = monthOf(today());
  const count = placementId ? await generateAccruals(db, placementId, upTo) : await generateAllAccruals(db, upTo);
  revalidateCommission();
  return { count };
});

export const updateAccrualAction = authedAction(updateAccrualSchema, async ({ id, base }, _user, db) => {
  await updateAccrual(db, id, { baseMinor: base });
  revalidateCommission();
});

export const markReceivedAction = authedAction(markReceivedSchema, async ({ id, receivedAt }, _user, db) => {
  await markReceived(db, id, receivedAt);
  revalidateCommission();
});

export const unmarkReceivedAction = authedAction(idSchema, async ({ id }, _user, db) => {
  await unmarkReceived(db, id);
  revalidateCommission();
});
