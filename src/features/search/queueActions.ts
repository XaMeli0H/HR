'use server';

import { z } from 'zod';
import { searchAction } from './guard';
import { queueState, retryFailed } from './queue';

/*
 * No revalidation: a person may be reading a card of the list below the bar. The bar takes
 * the new numbers from the answer.
 */

export const retryFailedAction = searchAction(z.object({}), async (_input, _user, db) => {
  const now = Date.now();
  await retryFailed(db, now);
  return queueState(db, now);
});
