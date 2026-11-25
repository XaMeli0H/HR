'use server';

import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { authedAction } from '@/lib/action';
import { createPlacementSchema, endPlacementSchema, idSchema, updatePlacementSchema } from './schema';
import { cancelPlacement, createPlacement, endPlacement, reopenPlacement, revertStart, updatePlacement } from './service';

/** Placements show on the candidate card, the vacancy page and the commission page. */
function revalidatePlacements() {
  revalidatePath('/candidates', 'layout');
  revalidatePath('/vacancies', 'layout');
  revalidatePath('/commission');
}

export const createPlacementAction = authedAction(
  createPlacementSchema,
  async ({ salary, commission, ...input }) => {
    const { id } = await createPlacement(db, { ...input, salaryMinor: salary, commissionBps: commission });
    revalidatePlacements();
    return { id };
  },
);

export const updatePlacementAction = authedAction(
  updatePlacementSchema,
  async ({ id, salary, commission, ...input }) => {
    await updatePlacement(db, id, { ...input, salaryMinor: salary, commissionBps: commission });
    revalidatePlacements();
    return { id };
  },
);

export const endPlacementAction = authedAction(endPlacementSchema, async ({ id, endDate }) => {
  await endPlacement(db, id, endDate);
  revalidatePlacements();
});

export const cancelPlacementAction = authedAction(idSchema, async ({ id }) => {
  await cancelPlacement(db, id);
  revalidatePlacements();
});

/** Undo of a mistaken move to "working"; the candidate's stage is changed separately. */
export const revertStartAction = authedAction(idSchema, async ({ id }) => {
  await revertStart(db, id);
  revalidatePlacements();
});

/** Undo of a mistaken end; removed accruals come back with "accrue". */
export const reopenPlacementAction = authedAction(idSchema, async ({ id }) => {
  await reopenPlacement(db, id);
  revalidatePlacements();
});
