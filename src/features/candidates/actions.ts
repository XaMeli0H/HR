'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { db } from '@/db';
import { authedAction } from '@/lib/action';
import {
  changeStageSchema,
  createCandidateSchema,
  idSchema,
  setStatusSchema,
  updateCandidateSchema,
} from './schema';
import { changeStage, createCandidate, deleteCandidate, setStatus, updateCandidate } from './service';

/** Candidates show up in the list, every card tab and the funnel. */
function revalidateCandidates() {
  revalidatePath('/candidates', 'layout');
  revalidatePath('/funnel');
}

export const createCandidateAction = authedAction(createCandidateSchema, async (input, user) => {
  const { id } = await createCandidate(db, input, user.id);
  revalidateCandidates();
  return { id };
});

export const updateCandidateAction = authedAction(updateCandidateSchema, async ({ id, ...input }) => {
  await updateCandidate(db, id, input);
  revalidateCandidates();
  return { id };
});

export const changeStageAction = authedAction(changeStageSchema, async (input, user) => {
  await changeStage(db, input, user.id);
  revalidateCandidates();
});

export const setStatusAction = authedAction(setStatusSchema, async ({ id, status }) => {
  await setStatus(db, id, status);
  revalidateCandidates();
});

/**
 * On success redirects to the list from the server, so the deleted card route
 * is never re-rendered (no 404 flash). `authedAction` lets the redirect through.
 */
export const deleteCandidateAction = authedAction(idSchema, async ({ id }) => {
  await deleteCandidate(db, id);
  revalidateCandidates();
  redirect('/candidates');
});
