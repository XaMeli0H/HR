'use server';

import { z } from 'zod';
import { SEARCH_RATINGS } from '@/db/enums';
import { idSchema } from '@/features/candidates/schema';
import { hideMatch, rateMatch } from './findings';
import { searchAction } from './guard';
import { visibleText } from './text';

/*
 * Neither action revalidates: the card stays where it is in the list, so a person going
 * through the findings does not lose the place.
 *
 * Both answer with `at`, taken once the write is over: a list read before then may lack it.
 */

const rateSchema = idSchema.extend({
  rating: z.enum(SEARCH_RATINGS),
  reason: z.string().overwrite(visibleText).optional(),
});
const hideSchema = idSchema.extend({ hidden: z.boolean() });

export const rateFindingAction = searchAction(rateSchema, async ({ id, rating, reason }, user, db) => {
  const done = await rateMatch(db, id, rating, reason ?? null, user.id, Date.now());
  return { ...done, at: Date.now() };
});

export const hideFindingAction = searchAction(hideSchema, async ({ id, hidden }, _user, db) => {
  await hideMatch(db, id, hidden);
  return { at: Date.now() };
});
