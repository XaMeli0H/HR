'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { authedAction } from '@/lib/action';
import { createEmployerSchema, idSchema, updateEmployerSchema } from './schema';
import { archiveEmployer, createEmployer, deleteEmployer, unarchiveEmployer, updateEmployer } from './service';

/** Employer data shows up in its list and card, and in every vacancy list. */
function revalidateEmployers() {
  revalidatePath('/employers', 'layout');
  revalidatePath('/vacancies', 'layout');
}

/** Archiving closes open vacancies, which also changes the placement form and the employers report. */
export const archiveEmployerAction = authedAction(idSchema, async ({ id }, _user, db) => {
  await archiveEmployer(db, id);
  revalidateEmployers();
  revalidatePath('/candidates', 'layout');
  revalidatePath('/reports');
});

export const unarchiveEmployerAction = authedAction(idSchema, async ({ id }, _user, db) => {
  await unarchiveEmployer(db, id);
  revalidateEmployers();
  revalidatePath('/reports');
});

export const createEmployerAction = authedAction(createEmployerSchema, async (input, _user, db) => {
  const { id } = await createEmployer(db, input);
  revalidateEmployers();
  return { id };
});

export const updateEmployerAction = authedAction(updateEmployerSchema, async ({ id, ...input }, _user, db) => {
  await updateEmployer(db, id, input);
  revalidateEmployers();
  return { id };
});

/**
 * On success redirects to the list from the server, so the deleted card route
 * is never re-rendered (no 404 flash). `authedAction` lets the redirect through.
 */
export const deleteEmployerAction = authedAction(idSchema, async ({ id }, _user, db) => {
  await deleteEmployer(db, id);
  revalidateEmployers();
  redirect('/employers');
});
