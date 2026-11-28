'use server';

import { revalidatePath } from 'next/cache';
import { authedAction } from '@/lib/action';
import { createDeadlineSchema, deadlineIdSchema } from './schema';
import { completeDeadline, createDeadline, deleteDeadline, reopenDeadline } from './service';

/** Deadlines show on the card tab, the list, the dashboard and the menu counter (in the root layout). */
function revalidateDeadlines() {
  revalidatePath('/', 'layout');
}

export const createDeadlineAction = authedAction(createDeadlineSchema, async (input, user, db) => {
  const { id } = await createDeadline(db, input, user.id);
  revalidateDeadlines();
  return { id };
});

export const completeDeadlineAction = authedAction(deadlineIdSchema, async ({ id }, _user, db) => {
  await completeDeadline(db, id);
  revalidateDeadlines();
});

export const reopenDeadlineAction = authedAction(deadlineIdSchema, async ({ id }, _user, db) => {
  await reopenDeadline(db, id);
  revalidateDeadlines();
});

export const deleteDeadlineAction = authedAction(deadlineIdSchema, async ({ id }, _user, db) => {
  await deleteDeadline(db, id);
  revalidateDeadlines();
});
