import { and, asc, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import { inRoom, type BaseDb, type Db } from '@/db';
import {
  auditLog,
  candidates,
  documents,
  housingBeds,
  housingBlocks,
  housingBookings,
  housingEvents,
  housingLocations,
  housingProperties,
  housingStayCharges,
  housingStays,
  housingUnits,
  placements,
} from '@/db/schema';
import type { HousingChargePayer, HousingCheckoutSource, HousingOwnership, HousingUnitKind } from '@/db/enums';
import { AppError } from '@/lib/action';
import { housingToday as currentDay } from './clock';
import { isAmountInRange, type Currency } from '@/lib/money';
import { ACTIVE_PLACEMENT_STATUSES } from '@/features/placements/service';
import { assertRoomUser, getBaseCurrency } from '@/features/settings/service';
import { firstConflict, overlaps, stayEnd, type Conflict } from './status';

/*
 * Housing: the structure (locations → properties → units → beds) and what happens on a bed
 * (stays, bookings, blocks). Every write that could put two people on one bed runs in an
 * IMMEDIATE transaction and re-reads the bed inside it, so two people saving at the same
 * moment cannot both get the bed.
 */

type Reader = Pick<Db, 'select'>;

export const MAX_BEDS_PER_UNIT = 30;
const IMMEDIATE = { behavior: 'immediate' } as const;

export type Stay = typeof housingStays.$inferSelect;
export type Booking = typeof housingBookings.$inferSelect;
export type Block = typeof housingBlocks.$inferSelect;
export type Charge = typeof housingStayCharges.$inferSelect;
export type Warning = 'genderMismatch';

function clean(value: string | null | undefined): string | null {
  const v = value?.trim();
  return v ? v : null;
}

function required(value: string | null | undefined, field: string): string {
  const v = clean(value);
  if (!v) throw new AppError('common.errors.required', field);
  return v;
}

function checkDate(value: string, field: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw new AppError('common.errors.invalid', field);
  }
}

function checkRange(from: string, to: string | null, fromField: string, toField: string): void {
  checkDate(from, fromField);
  if (to !== null) {
    checkDate(to, toField);
    if (to <= from) throw new AppError('housing.errors.endBeforeStart', toField);
  }
}

/** Writes one line of the change log. */
export async function audit(
  tx: Pick<Db, 'insert'>,
  roomId: number,
  userId: number | null,
  entity: string,
  entityId: number,
  action: string,
  data?: Record<string, unknown>,
): Promise<void> {
  await tx.insert(auditLog).values({
    roomId,
    userId,
    at: Date.now(),
    entity,
    entityId,
    action,
    data: data ? JSON.stringify(data) : null,
  });
}

/* ---------- structure ---------- */

export type LocationInput = { name: string; managerUserId?: number | null; notes?: string | null };

export async function createLocation(db: Db, input: LocationInput, userId: number) {
  const roomId = db.roomId;
  if (input.managerUserId != null) await assertRoomUser(db, input.managerUserId);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(housingLocations)
      .values({
        roomId,
        name: required(input.name, 'name'),
        managerUserId: input.managerUserId ?? null,
        notes: clean(input.notes),
      })
      .returning();
    await audit(tx, roomId, userId, 'location', row.id, 'create', { name: row.name });
    return row;
  });
}

export async function updateLocation(db: Db, id: number, input: LocationInput, userId: number) {
  const roomId = db.roomId;
  if (input.managerUserId != null) await assertRoomUser(db, input.managerUserId);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(housingLocations)
      .set({ name: required(input.name, 'name'), managerUserId: input.managerUserId ?? null, notes: clean(input.notes) })
      .where(and(eq(housingLocations.id, id), eq(housingLocations.roomId, roomId)))
      .returning();
    if (!row) throw new AppError('housing.errors.notFound');
    await audit(tx, roomId, userId, 'location', id, 'update', { name: row.name, managerUserId: row.managerUserId });
    return row;
  });
}

async function requireLocation(db: Reader, roomId: number, id: number) {
  const [row] = await db
    .select()
    .from(housingLocations)
    .where(and(eq(housingLocations.id, id), eq(housingLocations.roomId, roomId)));
  if (!row) throw new AppError('housing.errors.notFound', 'locationId');
  if (row.archivedAt !== null) throw new AppError('housing.errors.archived', 'locationId');
  return row;
}

export type PropertyInput = {
  locationId: number;
  name: string;
  address?: string | null;
  ownership: HousingOwnership;
  siteContactName?: string | null;
  siteContactPhone?: string | null;
  rules?: string | null;
  notes?: string | null;
};

function propertyFields(input: Omit<PropertyInput, 'locationId'>) {
  return {
    name: required(input.name, 'name'),
    address: clean(input.address),
    ownership: input.ownership,
    siteContactName: clean(input.siteContactName),
    siteContactPhone: clean(input.siteContactPhone),
    rules: clean(input.rules),
    notes: clean(input.notes),
  };
}

export async function createProperty(db: Db, input: PropertyInput, userId: number) {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    await requireLocation(tx, roomId, input.locationId);
    const [row] = await tx
      .insert(housingProperties)
      .values({ roomId, locationId: input.locationId, ...propertyFields(input) })
      .returning();
    await audit(tx, roomId, userId, 'property', row.id, 'create', { name: row.name, locationId: row.locationId });
    return row;
  });
}

export async function updateProperty(db: Db, id: number, input: Omit<PropertyInput, 'locationId'>, userId: number) {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(housingProperties)
      .set(propertyFields(input))
      .where(and(eq(housingProperties.id, id), eq(housingProperties.roomId, roomId)))
      .returning();
    if (!row) throw new AppError('housing.errors.notFound');
    await audit(tx, roomId, userId, 'property', id, 'update', { name: row.name });
    return row;
  });
}

async function requireProperty(db: Reader, roomId: number, id: number) {
  const [row] = await db
    .select()
    .from(housingProperties)
    .where(and(eq(housingProperties.id, id), eq(housingProperties.roomId, roomId)));
  if (!row) throw new AppError('housing.errors.notFound', 'propertyId');
  if (row.archivedAt !== null) throw new AppError('housing.errors.archived', 'propertyId');
  return row;
}

export type UnitInput = {
  propertyId: number;
  floor?: string | null;
  number: string;
  kind: HousingUnitKind;
  bedCount: number;
};

function checkBedCount(n: number): void {
  if (!Number.isInteger(n) || n < 1 || n > MAX_BEDS_PER_UNIT) throw new AppError('housing.errors.bedCount', 'bedCount');
}

/** A unit (a room of a property) with `bedCount` beds numbered 1…n. */
export async function createUnit(db: Db, input: UnitInput, userId: number) {
  const roomId = db.roomId;
  checkBedCount(input.bedCount);
  return db.transaction(async (tx) => {
    await requireProperty(tx, roomId, input.propertyId);
    const [unit] = await tx
      .insert(housingUnits)
      .values({
        roomId,
        propertyId: input.propertyId,
        floor: clean(input.floor),
        number: required(input.number, 'number'),
        kind: input.kind,
      })
      .returning();
    await tx
      .insert(housingBeds)
      .values(Array.from({ length: input.bedCount }, (_, i) => ({ roomId, unitId: unit.id, number: String(i + 1) })));
    await audit(tx, roomId, userId, 'unit', unit.id, 'create', { number: unit.number, beds: input.bedCount });
    return unit;
  });
}

export async function updateUnit(
  db: Db,
  id: number,
  input: { floor?: string | null; number: string; kind: HousingUnitKind },
  userId: number,
) {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(housingUnits)
      .set({ floor: clean(input.floor), number: required(input.number, 'number'), kind: input.kind })
      .where(and(eq(housingUnits.id, id), eq(housingUnits.roomId, roomId)))
      .returning();
    if (!row) throw new AppError('housing.errors.notFound');
    await audit(tx, roomId, userId, 'unit', id, 'update', { number: row.number, kind: row.kind });
    return row;
  });
}

export async function addBed(db: Db, unitId: number, userId: number) {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const [unit] = await tx
      .select({ id: housingUnits.id, archivedAt: housingUnits.archivedAt })
      .from(housingUnits)
      .where(and(eq(housingUnits.id, unitId), eq(housingUnits.roomId, roomId)));
    if (!unit) throw new AppError('housing.errors.notFound');
    if (unit.archivedAt !== null) throw new AppError('housing.errors.archived');
    const beds = await tx
      .select({ number: housingBeds.number, archivedAt: housingBeds.archivedAt })
      .from(housingBeds)
      .where(and(eq(housingBeds.unitId, unitId), eq(housingBeds.roomId, roomId)));
    if (beds.filter((b) => b.archivedAt === null).length >= MAX_BEDS_PER_UNIT) {
      throw new AppError('housing.errors.bedCount');
    }
    const next = Math.max(0, ...beds.map((b) => Number(b.number) || 0)) + 1;
    const [bed] = await tx.insert(housingBeds).values({ roomId, unitId, number: String(next) }).returning();
    await audit(tx, roomId, userId, 'bed', bed.id, 'create', { unitId });
    return bed;
  });
}

/**
 * Takes a bed out of the unit (capacity goes down by one). Refused while somebody lives on it
 * or it is booked on or after `today`: history stays, the bed is only hidden from now on.
 */
export async function archiveBed(db: Db, bedId: number, today: string, userId: number): Promise<void> {
  const roomId = db.roomId;
  await db.transaction(async (tx) => {
    await requireBed(tx, roomId, bedId);
    const { stays, bookings } = await bedRows(tx, roomId, bedId);
    if (firstConflict(today, null, stays, bookings, [], { today })) throw new AppError('housing.errors.bedInUse');
    await tx
      .update(housingBeds)
      .set({ archivedAt: Date.now() })
      .where(and(eq(housingBeds.id, bedId), eq(housingBeds.roomId, roomId)));
    await audit(tx, roomId, userId, 'bed', bedId, 'archive');
  }, IMMEDIATE);
}

/** The bed with its unit and location; archived anywhere up the chain = not usable. */
async function requireBed(tx: Reader, roomId: number, bedId: number) {
  const [row] = await tx
    .select({
      bedArchivedAt: housingBeds.archivedAt,
      unitKind: housingUnits.kind,
      unitArchivedAt: housingUnits.archivedAt,
      propertyArchivedAt: housingProperties.archivedAt,
      locationArchivedAt: housingLocations.archivedAt,
      managerUserId: housingLocations.managerUserId,
    })
    .from(housingBeds)
    .innerJoin(housingUnits, and(eq(housingUnits.id, housingBeds.unitId), eq(housingUnits.roomId, roomId)))
    .innerJoin(
      housingProperties,
      and(eq(housingProperties.id, housingUnits.propertyId), eq(housingProperties.roomId, roomId)),
    )
    .innerJoin(
      housingLocations,
      and(eq(housingLocations.id, housingProperties.locationId), eq(housingLocations.roomId, roomId)),
    )
    .where(and(eq(housingBeds.id, bedId), eq(housingBeds.roomId, roomId)));
  if (!row) throw new AppError('housing.errors.bedNotFound', 'bedId');
  if (
    row.bedArchivedAt !== null ||
    row.unitArchivedAt !== null ||
    row.propertyArchivedAt !== null ||
    row.locationArchivedAt !== null
  ) {
    throw new AppError('housing.errors.archived', 'bedId');
  }
  return row;
}

/** Stays (ended ones included), bookings and blocks of one bed. */
async function bedRows(tx: Reader, roomId: number, bedId: number) {
  const [stays, bookings, blocks] = await Promise.all([
    tx
      .select()
      .from(housingStays)
      .where(and(eq(housingStays.roomId, roomId), eq(housingStays.bedId, bedId))),
    tx
      .select()
      .from(housingBookings)
      .where(and(eq(housingBookings.roomId, roomId), eq(housingBookings.bedId, bedId))),
    tx
      .select()
      .from(housingBlocks)
      .where(and(eq(housingBlocks.roomId, roomId), eq(housingBlocks.bedId, bedId))),
  ]);
  return { stays, bookings, blocks };
}

const CONFLICT_KEYS: Record<Conflict['kind'], string> = {
  stay: 'housing.errors.bedOccupied',
  booking: 'housing.errors.bedBooked',
  block: 'housing.errors.bedBlocked',
};

function conflictError(conflict: Conflict): AppError {
  return new AppError(CONFLICT_KEYS[conflict.kind]);
}

/* ---------- stays ---------- */

async function requireCandidate(tx: Reader, roomId: number, id: number) {
  const [row] = await tx
    .select({ id: candidates.id, gender: candidates.gender })
    .from(candidates)
    .where(and(eq(candidates.id, id), eq(candidates.roomId, roomId)));
  if (!row) throw new AppError('candidates.errors.notFound', 'candidateId');
  return row;
}

/** One person, one bed at a time: refuses when another stay of the candidate overlaps [from, to). */
async function assertCandidateFree(
  tx: Reader,
  roomId: number,
  candidateId: number,
  from: string,
  to: string | null,
  exceptStayId?: number,
): Promise<void> {
  const others = await tx
    .select()
    .from(housingStays)
    .where(and(eq(housingStays.roomId, roomId), eq(housingStays.candidateId, candidateId)));
  if (others.some((s) => s.id !== exceptStayId && overlaps(s.checkInDate, stayEnd(s, currentDay()), from, to))) {
    throw new AppError('housing.errors.candidateHasStay', 'candidateId');
  }
}

/**
 * The planned check-out when the user gave none: the end of the placement, else the earliest
 * expiry of a work or residence permit — whichever is after the check-in. Long stays often
 * have neither: then there is no planned date and the bed is held until check-out.
 */
export async function defaultCheckOut(
  tx: Reader,
  roomId: number,
  candidateId: number,
  checkInDate: string,
  placementId: number | null,
): Promise<{ date: string; source: Exclude<HousingCheckoutSource, 'manual'> } | null> {
  if (placementId !== null) {
    const [p] = await tx
      .select({ endDate: placements.endDate })
      .from(placements)
      .where(and(eq(placements.id, placementId), eq(placements.roomId, roomId)));
    if (p?.endDate && p.endDate > checkInDate) return { date: p.endDate, source: 'placement_end' };
  }
  const permits = await tx
    .select({ expiresAt: documents.expiresAt })
    .from(documents)
    .where(
      and(
        eq(documents.roomId, roomId),
        eq(documents.candidateId, candidateId),
        inArray(documents.type, ['work_permit', 'residence_permit']),
      ),
    );
  const dates = permits.map((d) => d.expiresAt).filter((d): d is string => d !== null && d > checkInDate);
  if (dates.length === 0) return null;
  return { date: dates.sort()[0], source: 'permit_expiry' };
}

async function activePlacementOf(tx: Reader, roomId: number, candidateId: number): Promise<number | null> {
  const [row] = await tx
    .select({ id: placements.id })
    .from(placements)
    .where(
      and(
        eq(placements.roomId, roomId),
        eq(placements.candidateId, candidateId),
        inArray(placements.status, ACTIVE_PLACEMENT_STATUSES),
      ),
    )
    .orderBy(asc(placements.id))
    .limit(1);
  return row?.id ?? null;
}

export type ChargeInput = { payer: HousingChargePayer; monthlyMinor: number; currency: Currency };

function checkCharge(charge: ChargeInput): void {
  if (charge.payer === 'none') return;
  if (!Number.isInteger(charge.monthlyMinor) || charge.monthlyMinor < 0 || !isAmountInRange(charge.monthlyMinor)) {
    throw new AppError('common.errors.invalid', 'monthlyMinor');
  }
}

function chargeValues(charge: ChargeInput) {
  return {
    payer: charge.payer,
    monthlyMinor: charge.payer === 'none' ? 0 : charge.monthlyMinor,
    currency: charge.currency,
  };
}

function genderWarning(kind: HousingUnitKind, gender: string | null): Warning[] {
  if (gender === null) return [];
  if ((kind === 'male' && gender !== 'male') || (kind === 'female' && gender !== 'female')) return ['genderMismatch'];
  return [];
}

/** Marks the candidate's own open bookings of a bed as turned into `stayId`. */
async function closeOwnBookings(tx: Pick<Db, 'update'>, roomId: number, ids: number[], stayId: number) {
  if (ids.length === 0) return;
  await tx
    .update(housingBookings)
    .set({ status: 'checked_in', stayId })
    .where(and(eq(housingBookings.roomId, roomId), inArray(housingBookings.id, ids)));
}

export type CheckInInput = {
  bedId: number;
  candidateId: number;
  checkInDate: string;
  /** undefined = take from the placement or a permit; null = no planned date (open-ended) */
  plannedCheckOutDate?: string | null;
  placementId?: number | null;
  comment?: string | null;
  charge?: ChargeInput;
};

/**
 * Puts a candidate on a bed. Refused when in the stay's period the bed is taken, booked for
 * somebody else or blocked, or the candidate lives elsewhere. The candidate's own bookings
 * of this bed become "checked in". A stay with no planned date holds the bed until check-out.
 */
export async function checkIn(
  db: Db,
  input: CheckInInput,
  userId: number,
): Promise<{ stay: Stay; warnings: Warning[] }> {
  const roomId = db.roomId;
  checkDate(input.checkInDate, 'checkInDate');
  if (input.plannedCheckOutDate) {
    checkRange(input.checkInDate, input.plannedCheckOutDate, 'checkInDate', 'plannedCheckOutDate');
  }
  if (input.charge) checkCharge(input.charge);
  const charge = input.charge ?? { payer: 'none' as const, monthlyMinor: 0, currency: await getBaseCurrency(db) };

  return db.transaction(async (tx) => {
    const bed = await requireBed(tx, roomId, input.bedId);
    const candidate = await requireCandidate(tx, roomId, input.candidateId);

    let placementId = input.placementId ?? null;
    if (placementId !== null) {
      const [p] = await tx
        .select({ candidateId: placements.candidateId })
        .from(placements)
        .where(and(eq(placements.id, placementId), eq(placements.roomId, roomId)));
      if (!p || p.candidateId !== input.candidateId) {
        throw new AppError('housing.errors.placementNotFound', 'placementId');
      }
    } else placementId = await activePlacementOf(tx, roomId, input.candidateId);

    let planned: string | null = null;
    let source: HousingCheckoutSource | null = null;
    if (input.plannedCheckOutDate !== undefined) {
      planned = input.plannedCheckOutDate;
      // "No date" chosen by hand is manual as well, so the sync does not fill it in later.
      source = 'manual';
    } else {
      const found = await defaultCheckOut(tx, roomId, input.candidateId, input.checkInDate, placementId);
      if (found) ({ date: planned, source } = found);
    }

    const rows = await bedRows(tx, roomId, input.bedId);
    const own = rows.bookings.filter((b) => b.status === 'active' && b.candidateId === input.candidateId);
    const others = rows.bookings.filter((b) => !own.includes(b));
    // An open stay past its planned date still holds the bed until tomorrow: check that far.
    const held = stayEnd({ plannedCheckOutDate: planned, actualCheckOutDate: null }, currentDay());
    const conflict = firstConflict(input.checkInDate, held, rows.stays, others, rows.blocks, { today: currentDay() });
    if (conflict) throw conflictError(conflict);
    await assertCandidateFree(tx, roomId, input.candidateId, input.checkInDate, held);

    const [stay] = await tx
      .insert(housingStays)
      .values({
        roomId,
        bedId: input.bedId,
        candidateId: input.candidateId,
        placementId,
        checkInDate: input.checkInDate,
        plannedCheckOutDate: planned,
        plannedCheckOutSource: source,
        comment: clean(input.comment),
        createdByUserId: userId,
      })
      .returning();
    await tx
      .insert(housingStayCharges)
      .values({ roomId, stayId: stay.id, fromDate: input.checkInDate, ...chargeValues(charge) });
    await closeOwnBookings(
      tx,
      roomId,
      own.map((b) => b.id),
      stay.id,
    );
    await audit(tx, roomId, userId, 'stay', stay.id, 'check_in', {
      bedId: stay.bedId,
      candidateId: stay.candidateId,
      checkInDate: stay.checkInDate,
      plannedCheckOutDate: planned,
    });
    return { stay, warnings: genderWarning(bed.unitKind, candidate.gender) };
  }, IMMEDIATE);
}

async function requireStay(tx: Reader, roomId: number, id: number): Promise<Stay> {
  const [row] = await tx
    .select()
    .from(housingStays)
    .where(and(eq(housingStays.id, id), eq(housingStays.roomId, roomId)));
  if (!row) throw new AppError('housing.errors.stayNotFound');
  return row;
}

async function requireOpenStay(tx: Reader, roomId: number, id: number): Promise<Stay> {
  const stay = await requireStay(tx, roomId, id);
  if (stay.actualCheckOutDate !== null) throw new AppError('housing.errors.stayEnded');
  return stay;
}

/** The manager of the location a bed is in (who hears about changes there). */
async function managerOf(tx: Reader, roomId: number, bedId: number): Promise<number | null> {
  const [row] = await tx
    .select({ managerUserId: housingLocations.managerUserId })
    .from(housingBeds)
    .innerJoin(housingUnits, and(eq(housingUnits.id, housingBeds.unitId), eq(housingUnits.roomId, roomId)))
    .innerJoin(
      housingProperties,
      and(eq(housingProperties.id, housingUnits.propertyId), eq(housingProperties.roomId, roomId)),
    )
    .innerJoin(
      housingLocations,
      and(eq(housingLocations.id, housingProperties.locationId), eq(housingLocations.roomId, roomId)),
    )
    .where(and(eq(housingBeds.id, bedId), eq(housingBeds.roomId, roomId)));
  return row?.managerUserId ?? null;
}

/**
 * Changes (or clears, with null) the planned check-out of a stay. Extending it must not run
 * into the next booking or stay of the bed. Set by hand, it is no longer updated from the
 * placement or permits. The location's manager gets an event.
 */
export async function setPlannedCheckOut(db: Db, stayId: number, date: string | null, userId: number): Promise<Stay> {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const stay = await requireOpenStay(tx, roomId, stayId);
    if (date !== null) checkRange(stay.checkInDate, date, 'checkInDate', 'plannedCheckOutDate');
    if (date === stay.plannedCheckOutDate) return stay;

    const rows = await bedRows(tx, roomId, stay.bedId);
    const held = stayEnd({ plannedCheckOutDate: date, actualCheckOutDate: null }, currentDay());
    const conflict = firstConflict(stay.checkInDate, held, rows.stays, rows.bookings, rows.blocks, { stayId, today: currentDay() });
    if (conflict) throw conflictError(conflict);
    await assertCandidateFree(tx, roomId, stay.candidateId, stay.checkInDate, held, stayId);

    const [updated] = await tx
      .update(housingStays)
      .set({ plannedCheckOutDate: date, plannedCheckOutSource: 'manual' })
      .where(and(eq(housingStays.id, stayId), eq(housingStays.roomId, roomId)))
      .returning();
    await tx.insert(housingEvents).values({
      roomId,
      type: date === null ? 'checkout_cleared' : 'checkout_changed',
      userId: await managerOf(tx, roomId, stay.bedId),
      stayId,
      date,
      at: Date.now(),
    });
    await audit(tx, roomId, userId, 'stay', stayId, 'planned_check_out', { from: stay.plannedCheckOutDate, to: date });
    return updated;
  }, IMMEDIATE);
}

/**
 * Updates the planned check-out of a candidate's open stays from the placement or permits
 * (after either changed). Dates set by hand (and a "no date" chosen by hand) are left alone; a
 * date is cleared only when its automatic source is gone, and never moved into a conflict
 * (such a stay keeps its date and the manager gets an event).
 */
export async function syncPlannedCheckOut(db: Db, candidateId: number): Promise<void> {
  const roomId = db.roomId;
  await db.transaction(async (tx) => {
    const open = await tx
      .select()
      .from(housingStays)
      .where(
        and(
          eq(housingStays.roomId, roomId),
          eq(housingStays.candidateId, candidateId),
          isNull(housingStays.actualCheckOutDate),
          or(isNull(housingStays.plannedCheckOutSource), ne(housingStays.plannedCheckOutSource, 'manual')),
        ),
      );
    for (const stay of open) {
      const placementId = stay.placementId ?? (await activePlacementOf(tx, roomId, candidateId));
      const found = await defaultCheckOut(tx, roomId, candidateId, stay.checkInDate, placementId);
      if (!found) {
        // The date came from a placement end or a permit that is no longer there (e.g. the
        // placement was reopened): the stay becomes open-ended. Clearing never conflicts.
        if (stay.plannedCheckOutSource !== null && stay.plannedCheckOutDate !== null) {
          await tx
            .update(housingStays)
            .set({ plannedCheckOutDate: null, plannedCheckOutSource: null })
            .where(and(eq(housingStays.id, stay.id), eq(housingStays.roomId, roomId)));
          await tx.insert(housingEvents).values({
            roomId,
            type: 'checkout_cleared',
            userId: await managerOf(tx, roomId, stay.bedId),
            stayId: stay.id,
            date: null,
            at: Date.now(),
          });
          await audit(tx, roomId, null, 'stay', stay.id, 'planned_check_out', { from: stay.plannedCheckOutDate, to: null });
        }
        continue;
      }
      if (found.date === stay.plannedCheckOutDate) continue;
      const rows = await bedRows(tx, roomId, stay.bedId);
      const ignore = { stayId: stay.id, today: currentDay() };
      const held = stayEnd({ plannedCheckOutDate: found.date, actualCheckOutDate: null }, currentDay());
      if (firstConflict(stay.checkInDate, held, rows.stays, rows.bookings, rows.blocks, ignore)) {
        // The bed is taken after the old date: the manager decides (move the person or the booking).
        await tx.insert(housingEvents).values({
          roomId,
          type: 'checkout_conflict',
          userId: await managerOf(tx, roomId, stay.bedId),
          stayId: stay.id,
          date: found.date,
          at: Date.now(),
        });
        continue;
      }
      await tx
        .update(housingStays)
        .set({ plannedCheckOutDate: found.date, plannedCheckOutSource: found.source })
        .where(and(eq(housingStays.id, stay.id), eq(housingStays.roomId, roomId)));
      await tx.insert(housingEvents).values({
        roomId,
        type: 'checkout_changed',
        userId: await managerOf(tx, roomId, stay.bedId),
        stayId: stay.id,
        date: found.date,
        at: Date.now(),
      });
      await audit(tx, roomId, null, 'stay', stay.id, 'planned_check_out', {
        from: stay.plannedCheckOutDate,
        to: found.date,
        source: found.source,
      });
    }
  }, IMMEDIATE);
}

/**
 * After a placement or a permit changed: brings the candidate's planned check-outs up to date.
 * Never fails the change that triggered it (the housing part is logged and left as it was).
 */
export async function syncHousingAfterChange(db: Db, by: { candidateId: number } | { placementId: number }): Promise<void> {
  try {
    let candidateId: number | undefined;
    if ('candidateId' in by) candidateId = by.candidateId;
    else {
      const [row] = await db
        .select({ candidateId: placements.candidateId })
        .from(placements)
        .where(and(eq(placements.id, by.placementId), eq(placements.roomId, db.roomId)));
      candidateId = row?.candidateId;
    }
    if (candidateId !== undefined) await syncPlannedCheckOut(db, candidateId);
  } catch (error) {
    console.error('housing: could not update planned check-outs', by, error);
  }
}

/** Ends a stay: `date` is the day the bed is free again. */
export async function checkOut(db: Db, stayId: number, date: string, userId: number): Promise<Stay> {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const stay = await requireOpenStay(tx, roomId, stayId);
    checkRange(stay.checkInDate, date, 'checkInDate', 'date');
    const rows = await bedRows(tx, roomId, stay.bedId);
    // Ending earlier never clashes; ending later than the bed is held now must not run into the next person.
    const held = stayEnd(stay, currentDay());
    const conflict =
      held !== null && date > held
        ? firstConflict(held, date, rows.stays, rows.bookings, rows.blocks, { stayId, today: currentDay() })
        : null;
    if (conflict) throw conflictError(conflict);
    const [updated] = await tx
      .update(housingStays)
      .set({ actualCheckOutDate: date })
      .where(and(eq(housingStays.id, stayId), eq(housingStays.roomId, roomId)))
      .returning();
    await audit(tx, roomId, userId, 'stay', stayId, 'check_out', { date });
    return updated;
  }, IMMEDIATE);
}

/**
 * Moves a person to another bed on `date`: the old stay ends that day and a new one starts,
 * with the same planned check-out and the charge in force on that day.
 */
export async function moveStay(
  db: Db,
  stayId: number,
  input: { bedId: number; date: string },
  userId: number,
): Promise<{ stay: Stay; warnings: Warning[] }> {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const old = await requireOpenStay(tx, roomId, stayId);
    checkRange(old.checkInDate, input.date, 'checkInDate', 'date');
    const end = stayEnd(old, currentDay());
    if (end !== null && input.date >= end) throw new AppError('housing.errors.moveAfterEnd', 'date');
    if (input.bedId === old.bedId) throw new AppError('housing.errors.sameBed', 'bedId');

    const bed = await requireBed(tx, roomId, input.bedId);
    const candidate = await requireCandidate(tx, roomId, old.candidateId);
    const rows = await bedRows(tx, roomId, input.bedId);
    const own = rows.bookings.filter((b) => b.status === 'active' && b.candidateId === old.candidateId);
    const others = rows.bookings.filter((b) => !own.includes(b));
    // An overdue planned date (on or before the move) does not carry over: the new stay would end before it starts.
    const carried = old.plannedCheckOutDate !== null && old.plannedCheckOutDate > input.date;
    const planned = carried ? old.plannedCheckOutDate : null;
    const plannedSource = carried ? old.plannedCheckOutSource : null;
    const held = stayEnd({ plannedCheckOutDate: planned, actualCheckOutDate: null }, currentDay());
    const conflict = firstConflict(input.date, held, rows.stays, others, rows.blocks, { today: currentDay() });
    if (conflict) throw conflictError(conflict);

    await tx
      .update(housingStays)
      .set({ actualCheckOutDate: input.date })
      .where(and(eq(housingStays.id, stayId), eq(housingStays.roomId, roomId)));
    const [stay] = await tx
      .insert(housingStays)
      .values({
        roomId,
        bedId: input.bedId,
        candidateId: old.candidateId,
        placementId: old.placementId,
        checkInDate: input.date,
        plannedCheckOutDate: planned,
        plannedCheckOutSource: plannedSource,
        movedFromStayId: old.id,
        comment: old.comment,
        createdByUserId: userId,
      })
      .returning();
    // The charge in force on the move date, plus changes already set for later dates.
    const charge = await chargeOn(tx, roomId, old.id, input.date);
    const later = (
      await tx
        .select()
        .from(housingStayCharges)
        .where(and(eq(housingStayCharges.roomId, roomId), eq(housingStayCharges.stayId, old.id)))
    ).filter((c) => c.fromDate > input.date);
    const carry = [...(charge ? [{ ...charge, fromDate: input.date }] : []), ...later];
    if (carry.length > 0) {
      await tx.insert(housingStayCharges).values(
        carry.map((c) => ({
          roomId,
          stayId: stay.id,
          fromDate: c.fromDate,
          payer: c.payer,
          monthlyMinor: c.monthlyMinor,
          currency: c.currency,
        })),
      );
    }
    await closeOwnBookings(
      tx,
      roomId,
      own.map((b) => b.id),
      stay.id,
    );
    await audit(tx, roomId, userId, 'stay', old.id, 'move', { toStayId: stay.id, toBedId: input.bedId, date: input.date });
    return { stay, warnings: genderWarning(bed.unitKind, candidate.gender) };
  }, IMMEDIATE);
}

/* ---------- charges ---------- */

/** The charge in force on `date`: the latest row of the stay starting on or before it. */
async function chargeOn(tx: Reader, roomId: number, stayId: number, date: string): Promise<Charge | null> {
  const rows = await tx
    .select()
    .from(housingStayCharges)
    .where(and(eq(housingStayCharges.roomId, roomId), eq(housingStayCharges.stayId, stayId)));
  return rows.filter((r) => r.fromDate <= date).sort((a, b) => (a.fromDate < b.fromDate ? 1 : -1))[0] ?? null;
}

/** Who pays and how much from `fromDate` on; earlier months keep their terms. */
export async function setCharge(
  db: Db,
  stayId: number,
  fromDate: string,
  charge: ChargeInput,
  userId: number,
): Promise<void> {
  const roomId = db.roomId;
  checkDate(fromDate, 'fromDate');
  checkCharge(charge);
  const values = chargeValues(charge);
  await db.transaction(async (tx) => {
    const stay = await requireStay(tx, roomId, stayId);
    if (fromDate < stay.checkInDate) throw new AppError('housing.errors.chargeBeforeStay', 'fromDate');
    await tx
      .insert(housingStayCharges)
      .values({ roomId, stayId, fromDate, ...values })
      .onConflictDoUpdate({ target: [housingStayCharges.stayId, housingStayCharges.fromDate], set: values });
    await audit(tx, roomId, userId, 'stay', stayId, 'charge', { fromDate, ...values });
  });
}

/* ---------- bookings ---------- */

export type BookingInput = {
  bedId: number;
  candidateId?: number | null;
  guestName?: string | null;
  fromDate: string;
  toDate?: string | null;
};

/**
 * Holds a bed for a person from a date. On a bed somebody lives on it is allowed only when
 * that stay's planned check-out is on or before `fromDate` (booked "from the day it frees
 * up"); refused over another booking or a block.
 */
export async function createBooking(
  db: Db,
  input: BookingInput,
  userId: number,
): Promise<{ booking: Booking; warnings: Warning[] }> {
  const roomId = db.roomId;
  const toDate = input.toDate ?? null;
  checkRange(input.fromDate, toDate, 'fromDate', 'toDate');
  const guestName = clean(input.guestName);
  const candidateId = input.candidateId ?? null;
  if ((candidateId === null) === (guestName === null)) throw new AppError('housing.errors.bookingWho', 'candidateId');

  return db.transaction(async (tx) => {
    const bed = await requireBed(tx, roomId, input.bedId);
    const candidate = candidateId === null ? null : await requireCandidate(tx, roomId, candidateId);
    const rows = await bedRows(tx, roomId, input.bedId);
    const conflict = firstConflict(input.fromDate, toDate, rows.stays, rows.bookings, rows.blocks, {
      today: currentDay(),
    });
    if (conflict) throw conflictError(conflict);
    if (candidateId !== null) {
      const others = await tx
        .select()
        .from(housingBookings)
        .where(
          and(
            eq(housingBookings.roomId, roomId),
            eq(housingBookings.candidateId, candidateId),
            eq(housingBookings.status, 'active'),
          ),
        );
      if (others.some((b) => overlaps(b.fromDate, b.toDate, input.fromDate, toDate))) {
        throw new AppError('housing.errors.candidateHasBooking', 'candidateId');
      }
    }
    const [booking] = await tx
      .insert(housingBookings)
      .values({
        roomId,
        bedId: input.bedId,
        candidateId,
        guestName,
        fromDate: input.fromDate,
        toDate,
        createdByUserId: userId,
      })
      .returning();
    await audit(tx, roomId, userId, 'booking', booking.id, 'create', {
      bedId: booking.bedId,
      candidateId,
      guestName,
      fromDate: booking.fromDate,
      toDate,
    });
    return { booking, warnings: candidate ? genderWarning(bed.unitKind, candidate.gender) : [] };
  }, IMMEDIATE);
}

export type GroupBookingItem = { bedId: number; candidateId?: number | null; guestName?: string | null };

/**
 * Books several beds for the same days at once, as picked in the search: all of them or none.
 * An error names the line of its bed (`candidate_<bedId>`, `guest_<bedId>` or `bed_<bedId>`),
 * so the form can show it there.
 */
export async function createBookings(
  db: Db,
  input: { fromDate: string; toDate?: string | null; items: GroupBookingItem[] },
  userId: number,
): Promise<Booking[]> {
  if (input.items.length === 0) throw new AppError('housing.errors.bookingNone');
  return db.transaction(async (tx) => {
    const inTx = inRoom(tx as unknown as BaseDb, db.roomId);
    const booked: Booking[] = [];
    for (const item of input.items) {
      try {
        booked.push((await createBooking(inTx, { ...item, fromDate: input.fromDate, toDate: input.toDate }, userId)).booking);
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        const field =
          e.field === 'candidateId'
            ? `candidate_${item.bedId}`
            : e.field === 'guestName'
              ? `guest_${item.bedId}`
              : e.field === 'fromDate' || e.field === 'toDate'
                ? e.field
                : `bed_${item.bedId}`;
        throw new AppError(e.key, field);
      }
    }
    return booked;
  });
}

export async function cancelBooking(db: Db, bookingId: number, reason: string | null, userId: number): Promise<void> {
  const roomId = db.roomId;
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(housingBookings)
      .where(and(eq(housingBookings.id, bookingId), eq(housingBookings.roomId, roomId)));
    if (!row) throw new AppError('housing.errors.bookingNotFound');
    if (row.status !== 'active') throw new AppError('housing.errors.bookingClosed');
    await tx
      .update(housingBookings)
      .set({ status: 'cancelled', cancelReason: clean(reason) })
      .where(and(eq(housingBookings.id, bookingId), eq(housingBookings.roomId, roomId)));
    await audit(tx, roomId, userId, 'booking', bookingId, 'cancel', { reason: clean(reason) });
  });
}

/* ---------- blocks ---------- */

/** Closes a bed (repair, damage…) from a date; refused while somebody lives on it or it is booked then. */
export async function addBlock(
  db: Db,
  input: { bedId: number; fromDate: string; toDate?: string | null; reason: string },
  userId: number,
): Promise<Block> {
  const roomId = db.roomId;
  const toDate = input.toDate ?? null;
  checkRange(input.fromDate, toDate, 'fromDate', 'toDate');
  const reason = required(input.reason, 'reason');
  return db.transaction(async (tx) => {
    await requireBed(tx, roomId, input.bedId);
    const rows = await bedRows(tx, roomId, input.bedId);
    const conflict = firstConflict(input.fromDate, toDate, rows.stays, rows.bookings, rows.blocks, {
      today: currentDay(),
    });
    if (conflict) throw conflictError(conflict);
    const [block] = await tx
      .insert(housingBlocks)
      .values({ roomId, bedId: input.bedId, fromDate: input.fromDate, toDate, reason, createdByUserId: userId })
      .returning();
    await audit(tx, roomId, userId, 'block', block.id, 'create', {
      bedId: block.bedId,
      fromDate: block.fromDate,
      toDate,
      reason,
    });
    return block;
  }, IMMEDIATE);
}

/** Reopens a blocked bed from `date` (the block ends that day; a block not yet begun is removed). */
export async function endBlock(db: Db, blockId: number, date: string, userId: number): Promise<void> {
  const roomId = db.roomId;
  checkDate(date, 'date');
  await db.transaction(async (tx) => {
    const [block] = await tx
      .select()
      .from(housingBlocks)
      .where(and(eq(housingBlocks.id, blockId), eq(housingBlocks.roomId, roomId)));
    if (!block) throw new AppError('housing.errors.notFound');
    if (block.toDate !== null && block.toDate <= date) return;
    const where = and(eq(housingBlocks.id, blockId), eq(housingBlocks.roomId, roomId));
    if (date <= block.fromDate) await tx.delete(housingBlocks).where(where);
    else await tx.update(housingBlocks).set({ toDate: date }).where(where);
    await audit(tx, roomId, userId, 'block', blockId, 'end', { date });
  });
}
