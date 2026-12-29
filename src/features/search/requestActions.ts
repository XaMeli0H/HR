'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { searchAi } from './ai';
import { draftRequest, draftSchema } from './draft';
import { searchAction } from './guard';
import { startRecheck } from './recheck';
import { removeRequest } from './remove';
import { createRequest, fromVacancy, setRequestState, updateRequest } from './requests';
import { requestIdSchema, requestSchema, requestStateSchema } from './requestSchema';

const vacancySchema = z.object({ vacancyId: z.number().int().positive() });
const updateSchema = requestSchema.extend({ ...requestIdSchema.shape, expectedUpdatedAt: z.number().int() });

/** The requests, their names and numbers are on every page of the section. */
function refreshSearch(): void {
  revalidatePath('/search', 'layout');
}

/** The AI's draft for the form; nothing is stored until the person saves it. */
export const draftRequestAction = searchAction(draftSchema, (input, _user, db) =>
  draftRequest(db, searchAi(), input, Date.now()),
);

export const vacancyTextAction = searchAction(vacancySchema, ({ vacancyId }, _user, db) => fromVacancy(db, vacancyId));

export const createRequestAction = searchAction(requestSchema, async (input, user, db) => {
  const { id } = await createRequest(db, input, user.id, Date.now());
  refreshSearch();
  return { id };
});

/** The stored request goes back: the form needs its new ids and `updatedAt` to save once more. */
export const updateRequestAction = searchAction(updateSchema, async ({ id, expectedUpdatedAt, ...input }, _user, db) => {
  const request = await updateRequest(db, id, input, expectedUpdatedAt, Date.now());
  refreshSearch();
  return request;
});

export const setRequestStateAction = searchAction(requestStateSchema, async ({ id, state }, _user, db) => {
  await setRequestState(db, id, state);
  refreshSearch();
});

/**
 * Redirects from here, so that the page of a deleted request is never rendered again (no flash
 * of "not found") and does not stay in the history. `authedAction` lets the redirect through.
 */
export const removeRequestAction = searchAction(requestIdSchema, async ({ id }, user, db) => {
  await removeRequest(db, user, id);
  refreshSearch();
  redirect('/search/requests', 'replace');
});

export const startRecheckAction = searchAction(requestIdSchema, async ({ id }, _user, db) => {
  const count = await startRecheck(db, id, Date.now());
  // The queue above the tabs has grown.
  refreshSearch();
  return { count };
});
