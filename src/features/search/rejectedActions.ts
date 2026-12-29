'use server';

import { z } from 'zod';
import { promoteItem } from './findings';
import { searchAction } from './guard';

/*
 * No revalidation: the card stays where it is, so a person going down the list does not lose
 * the place. The other pages of the section are read anew when they are opened.
 *
 * The answer is `at`, taken once the write is over: a list read before then may lack it.
 */

const id = z.number().int().positive();

export const promoteItemAction = searchAction(z.object({ itemId: id, requestId: id }), async (input, user, db) => {
  await promoteItem(db, input.itemId, input.requestId, user.id, Date.now());
  return { at: Date.now() };
});
