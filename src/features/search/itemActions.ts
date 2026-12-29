'use server';

import { revalidatePath } from 'next/cache';
import { idSchema } from '@/features/candidates/schema';
import { searchAction } from './guard';
import { removeItem } from './remove';

export const removeItemAction = searchAction(idSchema, async ({ id }, user, db) => {
  await removeItem(db, user, id);
  // The advert leaves the findings, the rejected ones and the numbers of the section.
  revalidatePath('/search', 'layout');
});
