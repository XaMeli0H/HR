'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { authedAction } from '@/lib/action';
import { addVacancyCandidate, deleteVacancyFile, removeVacancyCandidate, updateVacancyCandidate } from './pipeline';
import {
  addVacancyCandidateSchema,
  createVacancySchema,
  idSchema,
  updateVacancyCandidateSchema,
  updateVacancySchema,
} from './schema';
import { createVacancy, deleteVacancy, updateVacancy, type VacancyInput } from './service';

/** Vacancies show up in their list and card, and on the employer card. */
function revalidateVacancies() {
  revalidatePath('/vacancies', 'layout');
  revalidatePath('/employers', 'layout');
}

type FormFields = {
  salary: number | null;
  salaryMax: number | null;
  recruitmentFee: number | null;
  commission: number | null;
} & Omit<VacancyInput, 'salaryMinor' | 'salaryMaxMinor' | 'recruitmentFeeMinor' | 'defaultCommissionBps'>;

function toInput({ salary, salaryMax, recruitmentFee, commission, ...rest }: FormFields): VacancyInput {
  return {
    ...rest,
    salaryMinor: salary,
    salaryMaxMinor: salaryMax,
    recruitmentFeeMinor: recruitmentFee,
    defaultCommissionBps: commission,
  };
}

export const createVacancyAction = authedAction(createVacancySchema, async (input, user, db) => {
  const { id } = await createVacancy(db, toInput(input), user.id);
  revalidateVacancies();
  return { id };
});

export const updateVacancyAction = authedAction(updateVacancySchema, async ({ id, ...input }, user, db) => {
  await updateVacancy(db, id, toInput(input), user.id);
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

/* ---------- candidates and files of a vacancy ---------- */

export const addVacancyCandidateAction = authedAction(addVacancyCandidateSchema, async ({ vacancyId, candidateId }, user, db) => {
  await addVacancyCandidate(db, vacancyId, candidateId, user.id);
  revalidatePath(`/vacancies/${vacancyId}`);
  return null;
});

export const updateVacancyCandidateAction = authedAction(updateVacancyCandidateSchema, async ({ id, ...input }, user, db) => {
  await updateVacancyCandidate(db, id, input, user.id);
  revalidatePath('/vacancies', 'layout');
  return null;
});

export const removeVacancyCandidateAction = authedAction(idSchema, async ({ id }, user, db) => {
  await removeVacancyCandidate(db, id, user.id);
  revalidatePath('/vacancies', 'layout');
  return null;
});

export const deleteVacancyFileAction = authedAction(idSchema, async ({ id }, user, db) => {
  const vacancyId = await deleteVacancyFile(db, id, user.id);
  revalidatePath(`/vacancies/${vacancyId}`);
  return null;
});
