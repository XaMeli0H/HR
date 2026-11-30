'use server';

import { revalidatePath } from 'next/cache';
import { syncHousingAfterChange } from '@/features/housing/service';
import { authedAction } from '@/lib/action';
import { createPlacementSchema, endPlacementSchema, idSchema, updatePlacementSchema } from './schema';
import { cancelPlacement, createPlacement, endPlacement, reopenPlacement, revertStart, updatePlacement } from './service';

/** Placements show on the candidate card, the vacancy page and the commission page. */
function revalidatePlacements() {
  revalidatePath('/housing', 'layout');
  revalidatePath('/candidates', 'layout');
  revalidatePath('/vacancies', 'layout');
  revalidatePath('/commission');
}

export const createPlacementAction = authedAction(
  createPlacementSchema,
  async ({ salary, commission, ...input }, _user, db) => {
    const { id } = await createPlacement(db, { ...input, salaryMinor: salary, commissionBps: commission });
    await syncHousingAfterChange(db, { placementId: id });
    revalidatePlacements();
    return { id };
  },
);

export const updatePlacementAction = authedAction(
  updatePlacementSchema,
  async ({ id, salary, commission, ...input }, _user, db) => {
    await updatePlacement(db, id, { ...input, salaryMinor: salary, commissionBps: commission });
    await syncHousingAfterChange(db, { placementId: id });
    revalidatePlacements();
    return { id };
  },
);

export const endPlacementAction = authedAction(endPlacementSchema, async ({ id, endDate }, _user, db) => {
  await endPlacement(db, id, endDate);
  await syncHousingAfterChange(db, { placementId: id });
  revalidatePlacements();
});

export const cancelPlacementAction = authedAction(idSchema, async ({ id }, _user, db) => {
  await cancelPlacement(db, id);
  await syncHousingAfterChange(db, { placementId: id });
  revalidatePlacements();
});

/** Undo of a mistaken move to "working"; the candidate's stage is changed separately. */
export const revertStartAction = authedAction(idSchema, async ({ id }, _user, db) => {
  await revertStart(db, id);
  await syncHousingAfterChange(db, { placementId: id });
  revalidatePlacements();
});

/** Undo of a mistaken end; removed accruals come back with "accrue". */
export const reopenPlacementAction = authedAction(idSchema, async ({ id }, _user, db) => {
  await reopenPlacement(db, id);
  await syncHousingAfterChange(db, { placementId: id });
  revalidatePlacements();
});
