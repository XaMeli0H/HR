'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { AppError, authedAction } from '@/lib/action';
import { today } from '@/lib/dates';
import { LOCALES } from '@/i18n/config';
import { loadMessages } from '@/i18n/messages';
import { importAliases, readImport, runImport, verifyImport } from './csvImport';
import { markHousingEventsRead } from './events';
import { addCost, createLease } from './leases';
import {
  bedIdSchema,
  blockSchema,
  bookingSchema,
  groupBookingSchema,
  cancelBookingSchema,
  chargeSchema,
  checkInSchema,
  checkOutSchema,
  costSchema,
  createPropertySchema,
  endBlockSchema,
  idSchema,
  leaseSchema,
  locationSchema,
  moveSchema,
  plannedCheckOutSchema,
  unitIdSchema,
  unitSchema,
  updatePropertySchema,
  MAX_IMPORT_CHARS,
} from './schema';
import {
  addBed,
  addBlock,
  archiveBed,
  cancelBooking,
  checkIn,
  checkOut,
  createBooking,
  createBookings,
  createLocation,
  createProperty,
  createUnit,
  endBlock,
  moveStay,
  setCharge,
  setPlannedCheckOut,
  updateLocation,
  updateProperty,
} from './service';

/** Housing shows on its own pages and in the "Housing" block of the candidate card. */
function revalidateHousing() {
  revalidatePath('/housing', 'layout');
  revalidatePath('/candidates', 'layout');
}

export const createLocationAction = authedAction(locationSchema, async (input, user, db) => {
  const location = await createLocation(db, input, user.id);
  revalidateHousing();
  return { id: location.id };
});

export const updateLocationAction = authedAction(locationSchema.extend(idSchema.shape), async ({ id, ...input }, user, db) => {
  await updateLocation(db, id, input, user.id);
  revalidateHousing();
  return { id };
});

export const createPropertyAction = authedAction(createPropertySchema, async (input, user, db) => {
  const property = await createProperty(db, input, user.id);
  revalidateHousing();
  return { id: property.id };
});

export const updatePropertyAction = authedAction(updatePropertySchema, async ({ id, ...input }, user, db) => {
  await updateProperty(db, id, input, user.id);
  revalidateHousing();
  return { id };
});

export const createUnitAction = authedAction(unitSchema, async (input, user, db) => {
  const unit = await createUnit(db, input, user.id);
  revalidateHousing();
  return { id: unit.id };
});

export const addBedAction = authedAction(unitIdSchema, async ({ unitId }, user, db) => {
  await addBed(db, unitId, user.id);
  revalidateHousing();
});

export const archiveBedAction = authedAction(bedIdSchema, async ({ bedId }, user, db) => {
  await archiveBed(db, bedId, today(), user.id);
  revalidateHousing();
});

export const checkInAction = authedAction(checkInSchema, async (input, user, db) => {
  let planned: string | null | undefined;
  if (input.plannedMode === 'auto') planned = undefined;
  else if (input.plannedMode === 'none') planned = null;
  else if (!input.plannedCheckOutDate) throw new AppError('common.errors.required', 'plannedCheckOutDate');
  else planned = input.plannedCheckOutDate;
  const { warnings } = await checkIn(
    db,
    {
      bedId: input.bedId,
      candidateId: input.candidateId,
      checkInDate: input.checkInDate,
      plannedCheckOutDate: planned,
      comment: input.comment,
      charge: { payer: input.payer, monthlyMinor: input.monthly, currency: input.currency },
    },
    user.id,
  );
  revalidateHousing();
  return { warnings };
});

export const setPlannedCheckOutAction = authedAction(plannedCheckOutSchema, async ({ stayId, date }, user, db) => {
  await setPlannedCheckOut(db, stayId, date ?? null, user.id);
  revalidateHousing();
});

export const checkOutAction = authedAction(checkOutSchema, async ({ stayId, date }, user, db) => {
  await checkOut(db, stayId, date, user.id);
  revalidateHousing();
});

export const moveStayAction = authedAction(moveSchema, async ({ stayId, bedId, date }, user, db) => {
  const { warnings } = await moveStay(db, stayId, { bedId, date }, user.id);
  revalidateHousing();
  return { warnings };
});

export const setChargeAction = authedAction(chargeSchema, async (input, user, db) => {
  await setCharge(
    db,
    input.stayId,
    input.fromDate,
    { payer: input.payer, monthlyMinor: input.monthly, currency: input.currency },
    user.id,
  );
  revalidateHousing();
});

export const createBookingAction = authedAction(bookingSchema, async (input, user, db) => {
  await createBooking(db, input, user.id);
  revalidateHousing();
});

export const createBookingsAction = authedAction(groupBookingSchema, async (input, user, db) => {
  const booked = await createBookings(db, input, user.id);
  revalidateHousing();
  return { count: booked.length };
});

export const cancelBookingAction = authedAction(cancelBookingSchema, async ({ id, reason }, user, db) => {
  await cancelBooking(db, id, reason ?? null, user.id);
  revalidateHousing();
});

export const addBlockAction = authedAction(blockSchema, async (input, user, db) => {
  await addBlock(db, input, user.id);
  revalidateHousing();
});

export const endBlockAction = authedAction(endBlockSchema, async ({ id, date }, user, db) => {
  await endBlock(db, id, date, user.id);
  revalidateHousing();
});

export const createLeaseAction = authedAction(leaseSchema, async ({ monthly, ...input }, user, db) => {
  await createLease(db, { ...input, monthlyMinor: monthly }, user.id);
  revalidateHousing();
});

export const addCostAction = authedAction(costSchema, async ({ amount, ...input }, user, db) => {
  await addCost(db, { ...input, amountMinor: amount }, user.id);
  revalidateHousing();
});

export const markEventsReadAction = authedAction(z.object({}), async (_input, user, db) => {
  await markHousingEventsRead(db, user.id);
  revalidateHousing();
});

const importSchema = z.object({ csv: z.string().max(MAX_IMPORT_CHARS), apply: z.boolean() });

/** Preview (`apply: false`) or apply a CSV of beds and residents; after applying, the 1:1 check. */
export const importHousingAction = authedAction(importSchema, async ({ csv, apply }, user, db) => {
  const messages = await Promise.all(LOCALES.map(async (l) => (await loadMessages(l)).housing as never));
  const { rows, errors } = readImport(csv, importAliases(messages));
  const empty = { rows: rows.length, locations: 0, properties: 0, units: 0, beds: 0, stays: 0 };
  if (errors.length > 0 || rows.length === 0) {
    return { applied: false, summary: empty, errors: errors.length > 0 ? errors : [{ line: 1, error: 'housing.import.errors.empty' }], mismatches: [] };
  }
  const result = await runImport(db, rows, user.id, apply);
  const applied = apply && result.errors.length === 0;
  if (applied) revalidatePath('/housing', 'layout');
  return { applied, ...result, mismatches: applied ? await verifyImport(db, rows) : [] };
});
