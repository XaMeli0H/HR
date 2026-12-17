'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getVacancy, listVacancyOptions } from '@/features/vacancies/service';
import { AppError, authedAction } from '@/lib/action';
import {
  changeStageSchema,
  createCandidateSchema,
  idSchema,
  setStatusSchema,
  updateCandidateSchema,
} from './schema';
import {
  changeStage,
  createCandidate,
  deleteCandidate,
  setStatus,
  updateCandidate,
  type CandidateInput,
} from './service';

/** Candidates show up in the list and every card tab. */
function revalidateCandidates() {
  revalidatePath('/candidates', 'layout');
}

/** Form's `desiredSalary` (minor units) becomes the service's `desiredSalaryMinor`. */
function withSalary<T extends { desiredSalary: number | null; desiredSalaryCurrency?: CandidateInput['desiredSalaryCurrency'] }>(
  input: T,
) {
  const { desiredSalary, ...rest } = input;
  return { ...rest, desiredSalaryMinor: desiredSalary };
}

/** Creates the candidate and, when a vacancy was chosen, adds them to its selection. */
export const createCandidateAction = authedAction(createCandidateSchema, async ({ vacancyId, ...fields }, user, db) => {
  if (vacancyId != null) {
    // Checked before anything is created, so a bad choice leaves no half-made candidate.
    const vacancy = await getVacancy(db, vacancyId);
    if (!vacancy) throw new AppError('vacancies.errors.notFound', 'vacancyId');
    // The same rule as the form's list: an open vacancy of an employer that is not archived.
    const open = (await listVacancyOptions(db)).some((v) => v.id === vacancyId);
    if (!open) throw new AppError('candidates.errors.vacancyNotActive', 'vacancyId');
  }
  const { id } = await createCandidate(db, withSalary(fields), user.id, vacancyId ?? undefined);
  if (vacancyId != null) revalidatePath(`/vacancies/${vacancyId}`);
  revalidateCandidates();
  return { id };
});

export const updateCandidateAction = authedAction(updateCandidateSchema, async ({ id, ...input }, _user, db) => {
  await updateCandidate(db, id, withSalary(input));
  revalidateCandidates();
  return { id };
});

export const changeStageAction = authedAction(changeStageSchema, async (input, user, db) => {
  await changeStage(db, input, user.id);
  revalidateCandidates();
});

export const setStatusAction = authedAction(setStatusSchema, async ({ id, status, rejectionReason, rejectionComment }, _user, db) => {
  if (status === 'rejected' && !rejectionReason) {
    throw new AppError('candidates.errors.rejectionReasonRequired', 'rejectionReason');
  }
  await setStatus(db, id, status, { reason: rejectionReason, comment: rejectionComment });
  revalidateCandidates();
});

/**
 * On success redirects to the list from the server, so the deleted card route
 * is never re-rendered (no 404 flash). `authedAction` lets the redirect through.
 */
export const deleteCandidateAction = authedAction(idSchema, async ({ id }, _user, db) => {
  await deleteCandidate(db, id);
  revalidateCandidates();
  redirect('/candidates');
});
