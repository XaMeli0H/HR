'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { authedAction } from '@/lib/action';
import { createVacancySchema, idSchema, updateVacancySchema } from './schema';
import { createVacancy, deleteVacancy, updateVacancy, type VacancyInput } from './service';

/** Vacancies show up in their list and card, and on the employer card. */
function revalidateVacancies() {
  revalidatePath('/vacancies', 'layout');
  revalidatePath('/employers', 'layout');
}

type FormFields = {
  salary: number | null;
  commission: number | null;
} & Omit<VacancyInput, 'salaryMinor' | 'defaultCommissionBps'>;

function toInput({ salary, commission, ...rest }: FormFields): VacancyInput {
  return { ...rest, salaryMinor: salary, defaultCommissionBps: commission };
}

export const createVacancyAction = authedAction(createVacancySchema, async (input, _user, db) => {
  const { id } = await createVacancy(db, toInput(input));
  revalidateVacancies();
  return { id };
});

export const updateVacancyAction = authedAction(updateVacancySchema, async ({ id, ...input }, _user, db) => {
  await updateVacancy(db, id, toInput(input));
  revalidateVacancies();
  return { id };
});

/**
 * On success redirects to the list from the server, so the deleted card route
 * is never re-rendered (no 404 flash). `authedAction` lets the redirect through.
 */
export const deleteVacancyAction = authedAction(idSchema, async ({ id }, _user, db) => {
  await deleteVacancy(db, id);
  revalidateVacancies();
  redirect('/vacancies');
});
