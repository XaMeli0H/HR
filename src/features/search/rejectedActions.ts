'use server';

import { z } from 'zod';
import { promoteItem } from './findings';
import { searchAction } from './guard';

/*
 * No revalidation: the card stays where it is, so a person going down the list does not lose
 * the place. The other pages of the section are read anew when they are opened.
 */

const id = z.number().int().positive();

export const promoteItemAction = searchAction(z.object({ itemId: id, requestId: id }), async (input, user, db) => {
  await promoteItem(db, input.itemId, input.requestId, user.id, Date.now());
});
