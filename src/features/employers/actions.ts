'use server';

import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { authedAction } from '@/lib/action';
import { createEmployerSchema, idSchema, updateEmployerSchema } from './schema';
import { createEmployer, deleteEmployer, updateEmployer } from './service';

/** Employer data shows up in its list and card, and in every vacancy list. */
function revalidateEmployers() {
  revalidatePath('/employers', 'layout');
  revalidatePath('/vacancies', 'layout');
}

export const createEmployerAction = authedAction(createEmployerSchema, async (input) => {
  const { id } = await createEmployer(db, input);
  revalidateEmployers();
  return { id };
});

export const updateEmployerAction = authedAction(updateEmployerSchema, async ({ id, ...input }) => {
  await updateEmployer(db, id, input);
  revalidateEmployers();
  return { id };
});

export const deleteEmployerAction = authedAction(idSchema, async ({ id }) => {
  await deleteEmployer(db, id);
  revalidateEmployers();
});
