'use server';

import { z } from 'zod';
import { SEARCH_RATINGS } from '@/db/enums';
import { idSchema } from '@/features/candidates/schema';
import { hideMatch, rateMatch } from './findings';
import { searchAction } from './guard';

/*
 * Neither action revalidates: the card stays where it is in the list, so a person going
 * through the findings does not lose the place.
 */

const rateSchema = idSchema.extend({ rating: z.enum(SEARCH_RATINGS), reason: z.string().optional() });
const hideSchema = idSchema.extend({ hidden: z.boolean() });

export const rateFindingAction = searchAction(rateSchema, ({ id, rating, reason }, user, db) =>
  rateMatch(db, id, rating, reason ?? null, user.id, Date.now()),
);

export const hideFindingAction = searchAction(hideSchema, async ({ id, hidden }, _user, db) => {
  await hideMatch(db, id, hidden);
});
