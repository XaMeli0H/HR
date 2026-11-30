import { and, asc, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import type { Db } from '@/db';
import {
  candidates,
  housingBeds,
  housingBlocks,
  housingBookings,
  housingLeases,
  housingLocations,
  housingProperties,
  housingStays,
  housingUnits,
  placements,
  roomSettings,
  users,
  vacancies,
} from '@/db/schema';
import { ACTIVE_PLACEMENT_STATUSES } from '@/features/placements/service';
import type { HousingOwnership, HousingUnitKind } from '@/db/enums';
import { housingToday as currentDay } from './clock';
import {
  addCount,
  addDays,
  bedState,
  byBed,
  DEFAULT_SOON_DAYS,
  emptyCounts,
  firstConflict,
  SOON_DAYS_CHOICES,
  type BedStatus,
  type StatusCounts,
} from './status';

/*
 * What the housing screens show. Everything is computed from the same rows by
 * `bedState`, so the dashboard, the plan of a property and the search always agree.
 */

export const SOON_DAYS_KEY = 'housing.soonDays';

export async function getSoonDays(db: Db): Promise<number> {
  const [row] = await db
    .select({ value: roomSettings.value })
    .from(roomSettings)
    .where(and(eq(roomSettings.roomId, db.roomId), eq(roomSettings.key, SOON_DAYS_KEY)));
  const n = Number(row?.value);
  return (SOON_DAYS_CHOICES as readonly number[]).includes(n) ? n : DEFAULT_SOON_DAYS;
}

export type BedRow = {
  bedId: number;
  bedNumber: string;
  unitId: number;
  unitNumber: string;
  unitFloor: string | null;
  unitKind: HousingUnitKind;
  propertyId: number;
  propertyName: string;
  propertyAddress: string | null;
  ownership: HousingOwnership;
  locationId: number;
  locationName: string;
};

export type StayView = {
  id: number;
  bedId: number;
  candidateId: number;
  candidateName: string;
  checkInDate: string;
  plannedCheckOutDate: string | null;
  plannedCheckOutSource: string | null;
  actualCheckOutDate: string | null;
};

export type BookingView = {
  id: number;
  bedId: number;
  candidateId: number | null;
  name: string;
  fromDate: string;
  toDate: string | null;
  status: 'active' | 'checked_in' | 'cancelled';
};

export type BlockView = { id: number; bedId: number; fromDate: string; toDate: string | null; reason: string };

export type BedView = BedRow & {
  status: BedStatus;
  stay: StayView | null;
  nextBooking: BookingView | null;
  block: BlockView | null;
  overdue: boolean;
};

const fullName = (c: { firstName: string | null; lastName: string | null }) =>
  [c.lastName, c.firstName].filter(Boolean).join(' ');

/**
 * Beds in use (not archived anywhere up the chain) with their stays, bookings and blocks that
 * still matter on or after `from` (ended stays and past bookings are left out).
 */
export async function loadBeds(db: Db, from: string, where: { locationId?: number; propertyId?: number } = {}) {
  const roomId = db.roomId;
  const conditions = [
    eq(housingBeds.roomId, roomId),
    isNull(housingBeds.archivedAt),
    isNull(housingUnits.archivedAt),
    isNull(housingProperties.archivedAt),
    isNull(housingLocations.archivedAt),
  ];
  if (where.locationId !== undefined) conditions.push(eq(housingLocations.id, where.locationId));
  if (where.propertyId !== undefined) conditions.push(eq(housingProperties.id, where.propertyId));
  const beds: BedRow[] = await db
    .select({
      bedId: housingBeds.id,
      bedNumber: housingBeds.number,
      unitId: housingUnits.id,
      unitNumber: housingUnits.number,
      unitFloor: housingUnits.floor,
      unitKind: housingUnits.kind,
      propertyId: housingProperties.id,
      propertyName: housingProperties.name,
      propertyAddress: housingProperties.address,
      ownership: housingProperties.ownership,
      locationId: housingLocations.id,
      locationName: housingLocations.name,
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
    .where(and(...conditions))
    .orderBy(
      asc(housingLocations.name),
      asc(housingProperties.name),
      asc(housingUnits.floor),
      asc(housingUnits.number),
      asc(housingBeds.id),
    );
  const ids = beds.map((b) => b.bedId);
  if (ids.length === 0) return { beds, stays: [], bookings: [], blocks: [] };

  const [stays, bookings, blocks] = await Promise.all([
    db
      .select({
        id: housingStays.id,
        bedId: housingStays.bedId,
        candidateId: housingStays.candidateId,
        firstName: candidates.firstName,
        lastName: candidates.lastName,
        checkInDate: housingStays.checkInDate,
        plannedCheckOutDate: housingStays.plannedCheckOutDate,
        plannedCheckOutSource: housingStays.plannedCheckOutSource,
        actualCheckOutDate: housingStays.actualCheckOutDate,
      })
      .from(housingStays)
      .innerJoin(candidates, and(eq(candidates.id, housingStays.candidateId), eq(candidates.roomId, roomId)))
      .where(
        and(
          eq(housingStays.roomId, roomId),
          inArray(housingStays.bedId, ids),
          or(isNull(housingStays.actualCheckOutDate), gt(housingStays.actualCheckOutDate, from)),
        ),
      ),
    db
      .select({
        id: housingBookings.id,
        bedId: housingBookings.bedId,
        candidateId: housingBookings.candidateId,
        guestName: housingBookings.guestName,
        firstName: candidates.firstName,
        lastName: candidates.lastName,
        fromDate: housingBookings.fromDate,
        toDate: housingBookings.toDate,
        status: housingBookings.status,
      })
      .from(housingBookings)
      .leftJoin(candidates, and(eq(candidates.id, housingBookings.candidateId), eq(candidates.roomId, roomId)))
      .where(
        and(
          eq(housingBookings.roomId, roomId),
          inArray(housingBookings.bedId, ids),
          eq(housingBookings.status, 'active'),
          or(isNull(housingBookings.toDate), gt(housingBookings.toDate, from)),
        ),
      ),
    db
      .select({
        id: housingBlocks.id,
        bedId: housingBlocks.bedId,
        fromDate: housingBlocks.fromDate,
        toDate: housingBlocks.toDate,
        reason: housingBlocks.reason,
      })
      .from(housingBlocks)
      .where(
        and(
          eq(housingBlocks.roomId, roomId),
          inArray(housingBlocks.bedId, ids),
          or(isNull(housingBlocks.toDate), gt(housingBlocks.toDate, from)),
        ),
      ),
  ]);
  return {
    beds,
    stays: stays.map(({ firstName, lastName, ...s }): StayView => ({
      ...s,
      candidateName: fullName({ firstName, lastName }),
    })),
    bookings: bookings.map(({ firstName, lastName, guestName, ...b }): BookingView => ({
      ...b,
      name: b.candidateId !== null ? fullName({ firstName, lastName }) : (guestName ?? ''),
    })),
    blocks,
  };
}

/** Every bed in use with its state on `date`. */
export async function bedViews(
  db: Db,
  date: string,
  soonDays: number,
  where: { locationId?: number; propertyId?: number } = {},
): Promise<BedView[]> {
  const { beds, stays, bookings, blocks } = await loadBeds(db, date, where);
  const s = byBed(stays);
  const b = byBed(bookings);
  const k = byBed(blocks);
  const today = currentDay();
  return beds.map((bed) => ({
    ...bed,
    ...bedState(date, soonDays, s.get(bed.bedId) ?? [], b.get(bed.bedId) ?? [], k.get(bed.bedId) ?? [], today),
  }));
}

export type PropertySummary = {
  id: number;
  name: string;
  address: string | null;
  ownership: HousingOwnership;
  counts: StatusCounts;
};
export type LocationSummary = {
  id: number;
  name: string;
  managerName: string | null;
  counts: StatusCounts;
  properties: PropertySummary[];
};

/** What the dashboard (and a location page) is narrowed to; every field is optional. */
export type OverviewFilter = {
  locationId?: number;
  propertyId?: number;
  ownership?: HousingOwnership;
  kind?: HousingUnitKind;
  status?: BedStatus;
  /** beds whose resident works (agreed or working) for this employer */
  employerId?: number;
};

const isFiltered = (f: OverviewFilter) => Object.values(f).some((v) => v !== undefined);

/** Candidates with an agreed or working placement at the employer. */
async function workersOf(db: Db, employerId: number): Promise<Set<number>> {
  const rows = await db
    .select({ candidateId: placements.candidateId })
    .from(placements)
    .innerJoin(vacancies, and(eq(vacancies.id, placements.vacancyId), eq(vacancies.roomId, db.roomId)))
    .where(
      and(
        eq(placements.roomId, db.roomId),
        eq(vacancies.employerId, employerId),
        inArray(placements.status, [...ACTIVE_PLACEMENT_STATUSES]),
      ),
    );
  return new Set(rows.map((r) => r.candidateId));
}

/**
 * The dashboard on `date`: counts per location and property (sums of the same beds, so they
 * add up), who leaves soon, who arrives soon and who is past the planned check-out.
 */
export async function housingOverview(db: Db, date: string, soonDays: number, filter: OverviewFilter = {}) {
  const roomId = db.roomId;
  const [allViews, locations, properties, workers] = await Promise.all([
    bedViews(db, date, soonDays, { locationId: filter.locationId, propertyId: filter.propertyId }),
    db
      .select({ id: housingLocations.id, name: housingLocations.name, managerName: users.name })
      .from(housingLocations)
      .leftJoin(users, eq(users.id, housingLocations.managerUserId))
      .where(and(eq(housingLocations.roomId, roomId), isNull(housingLocations.archivedAt)))
      .orderBy(asc(housingLocations.name)),
    db
      .select({
        id: housingProperties.id,
        locationId: housingProperties.locationId,
        name: housingProperties.name,
        address: housingProperties.address,
        ownership: housingProperties.ownership,
      })
      .from(housingProperties)
      .where(and(eq(housingProperties.roomId, roomId), isNull(housingProperties.archivedAt)))
      .orderBy(asc(housingProperties.name)),
    filter.employerId === undefined ? null : workersOf(db, filter.employerId),
  ]);
  const views = allViews.filter(
    (v) =>
      (filter.ownership === undefined || v.ownership === filter.ownership) &&
      (filter.kind === undefined || v.unitKind === filter.kind) &&
      (filter.status === undefined || v.status === filter.status) &&
      (workers === null || (v.stay !== null && workers.has(v.stay.candidateId))),
  );

  const total = emptyCounts();
  const byLocation = new Map<number, LocationSummary>(
    locations.map((l) => [l.id, { ...l, counts: emptyCounts(), properties: [] }]),
  );
  const byProperty = new Map<number, PropertySummary>();
  for (const p of properties) {
    const summary = { id: p.id, name: p.name, address: p.address, ownership: p.ownership, counts: emptyCounts() };
    byProperty.set(p.id, summary);
    byLocation.get(p.locationId)?.properties.push(summary);
  }
  for (const v of views) {
    addCount(total, v.status);
    addCount(byLocation.get(v.locationId)!.counts, v.status);
    addCount(byProperty.get(v.propertyId)!.counts, v.status);
  }

  const leaving = views
    .filter((v) => v.status === 'soon_free' && v.stay!.plannedCheckOutDate !== null)
    .sort((a, b) => (a.stay!.plannedCheckOutDate! < b.stay!.plannedCheckOutDate! ? -1 : 1));
  const arriving = views
    .filter((v) => v.nextBooking && v.nextBooking.fromDate >= date && v.nextBooking.fromDate <= addDays(date, soonDays))
    .sort((a, b) => (a.nextBooking!.fromDate < b.nextBooking!.fromDate ? -1 : 1));
  // Past the planned check-out and not checked out: on today's dashboard these need a decision.
  const overdue = views.filter((v) => v.overdue);

  // Narrowed: only what has matching beds (or is the location / property asked for).
  const filtered = isFiltered(filter);
  const shown = (p: PropertySummary) => !filtered || p.counts.total > 0 || p.id === filter.propertyId;
  const locationList = [...byLocation.values()]
    .map((l) => ({ ...l, properties: l.properties.filter(shown) }))
    .filter((l) => !filtered || l.properties.length > 0 || l.id === filter.locationId);

  // Every bed of the properties shown, whatever the status / kind / employer filter: money is per property.
  const shownIds = new Set(locationList.flatMap((l) => l.properties.map((p) => p.id)));
  const propertyBeds = allViews.filter((v) => shownIds.has(v.propertyId));

  return { total, locations: locationList, leaving, arriving, overdue, views, propertyBeds };
}


export type UnitPlan = {
  id: number;
  number: string;
  floor: string | null;
  kind: HousingUnitKind;
  beds: BedView[];
  counts: StatusCounts;
};

/** A property's plan on `date`: its units with their beds and who is on each. */
export async function propertyPlan(db: Db, propertyId: number, date: string, soonDays: number) {
  const roomId = db.roomId;
  const [property] = await db
    .select({
      id: housingProperties.id,
      name: housingProperties.name,
      address: housingProperties.address,
      ownership: housingProperties.ownership,
      siteContactName: housingProperties.siteContactName,
      siteContactPhone: housingProperties.siteContactPhone,
      rules: housingProperties.rules,
      notes: housingProperties.notes,
      archivedAt: housingProperties.archivedAt,
      locationId: housingLocations.id,
      locationName: housingLocations.name,
    })
    .from(housingProperties)
    .innerJoin(
      housingLocations,
      and(eq(housingLocations.id, housingProperties.locationId), eq(housingLocations.roomId, roomId)),
    )
    .where(and(eq(housingProperties.id, propertyId), eq(housingProperties.roomId, roomId)));
  if (!property) return null;

  const [units, views, leases] = await Promise.all([
    db
      .select({ id: housingUnits.id, number: housingUnits.number, floor: housingUnits.floor, kind: housingUnits.kind })
      .from(housingUnits)
      .where(
        and(eq(housingUnits.roomId, roomId), eq(housingUnits.propertyId, propertyId), isNull(housingUnits.archivedAt)),
      )
      .orderBy(asc(housingUnits.floor), asc(housingUnits.number)),
    bedViews(db, date, soonDays, { propertyId }),
    db
      .select()
      .from(housingLeases)
      .where(and(eq(housingLeases.roomId, roomId), eq(housingLeases.propertyId, propertyId)))
      .orderBy(asc(housingLeases.startDate)),
  ]);
  const counts = emptyCounts();
  const plan: UnitPlan[] = units.map((u) => {
    const beds = views.filter((v) => v.unitId === u.id);
    const c = emptyCounts();
    for (const b of beds) {
      addCount(c, b.status);
      addCount(counts, b.status);
    }
    return { ...u, beds, counts: c };
  });
  return { property, units: plan, counts, leases };
}

export type PlaceOption = {
  propertyId: number;
  propertyName: string;
  locationName: string;
  /** free beds per unit, units with the most free beds first */
  units: { unitId: number; unitNumber: string; kind: HousingUnitKind; bedIds: number[]; bedNumbers: string[] }[];
  free: number;
  /** all `count` people fit in one unit */
  oneUnit: boolean;
};

/**
 * Where `count` people can live from `fromDate` (to `toDate`, or open-ended): beds with no
 * stay, booking or block in that period, grouped by property. Properties that fit everybody
 * in one unit come first, then those that fit everybody, then the rest.
 */
export async function findPlaces(
  db: Db,
  input: { locationId?: number; count: number; fromDate: string; toDate: string | null; kind?: HousingUnitKind },
): Promise<PlaceOption[]> {
  const { beds, stays, bookings, blocks } = await loadBeds(db, input.fromDate, { locationId: input.locationId });
  const s = byBed(stays);
  const b = byBed(bookings);
  const k = byBed(blocks);
  const today = currentDay();
  const options = new Map<number, PlaceOption>();
  for (const bed of beds) {
    if (input.kind && bed.unitKind !== input.kind && bed.unitKind !== 'mixed') continue;
    const conflict = firstConflict(
      input.fromDate,
      input.toDate,
      s.get(bed.bedId) ?? [],
      b.get(bed.bedId) ?? [],
      k.get(bed.bedId) ?? [],
      { today },
    );
    if (conflict) continue;
    let option = options.get(bed.propertyId);
    if (!option) {
      option = {
        propertyId: bed.propertyId,
        propertyName: bed.propertyName,
        locationName: bed.locationName,
        units: [],
        free: 0,
        oneUnit: false,
      };
      options.set(bed.propertyId, option);
    }
    let unit = option.units.find((u) => u.unitId === bed.unitId);
    if (!unit) {
      unit = { unitId: bed.unitId, unitNumber: bed.unitNumber, kind: bed.unitKind, bedIds: [], bedNumbers: [] };
      option.units.push(unit);
    }
    unit.bedIds.push(bed.bedId);
    unit.bedNumbers.push(bed.bedNumber);
    option.free += 1;
  }
  const list = [...options.values()];
  for (const o of list) {
    o.units.sort((a, b) => b.bedIds.length - a.bedIds.length);
    o.oneUnit = o.units.some((u) => u.bedIds.length >= input.count);
  }
  const rank = (o: PlaceOption) => (o.oneUnit ? 0 : o.free >= input.count ? 1 : 2);
  return list.sort((a, b) => rank(a) - rank(b) || b.free - a.free);
}

/** A candidate's stays (newest first) and open bookings, for the candidate card. */
export async function candidateHousing(db: Db, candidateId: number) {
  const roomId = db.roomId;
  const place = {
    bedNumber: housingBeds.number,
    unitNumber: housingUnits.number,
    propertyId: housingProperties.id,
    propertyName: housingProperties.name,
    locationName: housingLocations.name,
  };
  const joins = (bedId: typeof housingStays.bedId | typeof housingBookings.bedId) =>
    and(eq(housingBeds.id, bedId), eq(housingBeds.roomId, roomId));
  const [stays, bookings] = await Promise.all([
    db
      .select({
        id: housingStays.id,
        bedId: housingStays.bedId,
        checkInDate: housingStays.checkInDate,
        plannedCheckOutDate: housingStays.plannedCheckOutDate,
        plannedCheckOutSource: housingStays.plannedCheckOutSource,
        actualCheckOutDate: housingStays.actualCheckOutDate,
        ...place,
      })
      .from(housingStays)
      .innerJoin(housingBeds, joins(housingStays.bedId))
      .innerJoin(housingUnits, and(eq(housingUnits.id, housingBeds.unitId), eq(housingUnits.roomId, roomId)))
      .innerJoin(
        housingProperties,
        and(eq(housingProperties.id, housingUnits.propertyId), eq(housingProperties.roomId, roomId)),
      )
      .innerJoin(
        housingLocations,
        and(eq(housingLocations.id, housingProperties.locationId), eq(housingLocations.roomId, roomId)),
      )
      .where(and(eq(housingStays.roomId, roomId), eq(housingStays.candidateId, candidateId))),
    db
      .select({
        id: housingBookings.id,
        bedId: housingBookings.bedId,
        fromDate: housingBookings.fromDate,
        toDate: housingBookings.toDate,
        ...place,
      })
      .from(housingBookings)
      .innerJoin(housingBeds, joins(housingBookings.bedId))
      .innerJoin(housingUnits, and(eq(housingUnits.id, housingBeds.unitId), eq(housingUnits.roomId, roomId)))
      .innerJoin(
        housingProperties,
        and(eq(housingProperties.id, housingUnits.propertyId), eq(housingProperties.roomId, roomId)),
      )
      .innerJoin(
        housingLocations,
        and(eq(housingLocations.id, housingProperties.locationId), eq(housingLocations.roomId, roomId)),
      )
      .where(
        and(
          eq(housingBookings.roomId, roomId),
          eq(housingBookings.candidateId, candidateId),
          eq(housingBookings.status, 'active'),
        ),
      ),
  ]);
  stays.sort((a, b) => (a.checkInDate < b.checkInDate ? 1 : -1));
  return { stays, bookings, current: stays.find((s) => s.actualCheckOutDate === null) ?? null };
}

/** Locations for pickers (the search, the new property form). */
export async function listLocations(db: Db) {
  return db
    .select({ id: housingLocations.id, name: housingLocations.name, managerUserId: housingLocations.managerUserId })
    .from(housingLocations)
    .where(and(eq(housingLocations.roomId, db.roomId), isNull(housingLocations.archivedAt)))
    .orderBy(asc(housingLocations.name));
}

/** Properties for a filter, by name; optionally of one location. */
export async function listPropertyOptions(db: Db, locationId?: number) {
  return db
    .select({ id: housingProperties.id, name: housingProperties.name, locationId: housingProperties.locationId })
    .from(housingProperties)
    .where(
      and(
        eq(housingProperties.roomId, db.roomId),
        isNull(housingProperties.archivedAt),
        locationId === undefined ? undefined : eq(housingProperties.locationId, locationId),
      ),
    )
    .orderBy(asc(housingProperties.name));
}
