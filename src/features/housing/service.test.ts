import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import {
  candidates,
  housingBeds,
  housingBlocks,
  housingBookings,
  housingEvents,
  housingStayCharges,
  housingStays,
} from '@/db/schema';
import { createCandidate } from '@/features/candidates/service';
import { createUser } from '@/features/settings/service';
import { createTestDb } from '@/test/db';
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
} from './service';
import { addDays, bedState } from './status';
import { findPlaces, housingOverview } from './queries';
import { today } from '@/lib/dates';

let db: Db;
let userId: number;
let ravi: number;
let anna: number;
let unitId: number;
let propertyId: number;
let bed1: number;
let bed2: number;

async function beds(unit: number): Promise<number[]> {
  const rows = await db
    .select({ id: housingBeds.id })
    .from(housingBeds)
    .where(and(eq(housingBeds.roomId, db.roomId), eq(housingBeds.unitId, unit)));
  return rows.map((r) => r.id);
}

async function stateOf(bedId: number, date: string, soonDays = 30) {
  const [stays, bookings, blocks] = await Promise.all([
    db
      .select()
      .from(housingStays)
      .where(and(eq(housingStays.roomId, db.roomId), eq(housingStays.bedId, bedId))),
    db
      .select()
      .from(housingBookings)
      .where(and(eq(housingBookings.roomId, db.roomId), eq(housingBookings.bedId, bedId))),
    db
      .select()
      .from(housingBlocks)
      .where(and(eq(housingBlocks.roomId, db.roomId), eq(housingBlocks.bedId, bedId))),
  ]);
  return bedState(date, soonDays, stays, bookings, blocks, today());
}

beforeEach(async () => {
  db = await createTestDb();
  userId = (await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' })).id;
  ravi = (await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, userId)).id;
  anna = (await createCandidate(db, { firstName: 'Anna', lastName: 'Petrova', country: 'UA' }, userId)).id;
  const location = await createLocation(db, { name: 'Кишинёв', managerUserId: userId }, userId);
  const property = await createProperty(
    db,
    { locationId: location.id, name: 'Дом на Мира', ownership: 'lease_whole' },
    userId,
  );
  propertyId = property.id;
  unitId = (await createUnit(db, { propertyId: property.id, number: '1', kind: 'male', bedCount: 2 }, userId)).id;
  [bed1, bed2] = await beds(unitId);
});

describe('structure', () => {
  it('creates a unit with its beds and adds one more', async () => {
    expect(await beds(unitId)).toHaveLength(2);
    const bed = await addBed(db, unitId, userId);
    expect(bed.number).toBe('3');
    expect(await beds(unitId)).toHaveLength(3);
  });

  it('refuses a unit without beds', async () => {
    await expect(createUnit(db, { propertyId, number: '2', kind: 'mixed', bedCount: 0 }, userId)).rejects.toThrow(
      'housing.errors.bedCount',
    );
  });

  it('does not archive a bed somebody lives on', async () => {
    await checkIn(db, { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01' }, userId);
    await expect(archiveBed(db, bed1, '2046-06-01', userId)).rejects.toThrow('housing.errors.bedInUse');
    await archiveBed(db, bed2, '2046-06-01', userId);
    await expect(checkIn(db, { bedId: bed2, candidateId: anna, checkInDate: '2046-07-01' }, userId)).rejects.toThrow(
      'housing.errors.archived',
    );
  });
});

describe('check-in', () => {
  it('never puts two people on one bed', async () => {
    await checkIn(db, { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01' }, userId);
    await expect(checkIn(db, { bedId: bed1, candidateId: anna, checkInDate: '2047-05-01' }, userId)).rejects.toThrow(
      'housing.errors.bedOccupied',
    );
  });

  it('lets the next person in on the day the previous one leaves', async () => {
    await checkIn(
      db,
      { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01', plannedCheckOutDate: '2046-07-01' },
      userId,
    );
    await expect(
      checkIn(db, { bedId: bed1, candidateId: anna, checkInDate: '2046-06-30' }, userId),
    ).rejects.toThrow('housing.errors.bedOccupied');
    const { stay } = await checkIn(db, { bedId: bed1, candidateId: anna, checkInDate: '2046-07-01' }, userId);
    expect(stay.checkInDate).toBe('2046-07-01');
  });

  it('refuses an open-ended stay before a later one', async () => {
    await checkIn(
      db,
      { bedId: bed1, candidateId: ravi, checkInDate: '2046-09-01', plannedCheckOutDate: '2047-09-01' },
      userId,
    );
    await expect(
      checkIn(db, { bedId: bed1, candidateId: anna, checkInDate: '2046-01-01', plannedCheckOutDate: null }, userId),
    ).rejects.toThrow('housing.errors.bedOccupied');
  });

  it('keeps one person on one bed at a time', async () => {
    await checkIn(db, { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01' }, userId);
    await expect(checkIn(db, { bedId: bed2, candidateId: ravi, checkInDate: '2046-03-01' }, userId)).rejects.toThrow(
      'housing.errors.candidateHasStay',
    );
  });

  it('refuses a blocked bed', async () => {
    await addBlock(db, { bedId: bed1, fromDate: '2046-03-01', toDate: '2046-04-01', reason: 'ремонт' }, userId);
    await expect(
      checkIn(db, { bedId: bed1, candidateId: ravi, checkInDate: '2046-02-01', plannedCheckOutDate: '2046-03-15' }, userId),
    ).rejects.toThrow('housing.errors.bedBlocked');
    await checkIn(
      db,
      { bedId: bed1, candidateId: ravi, checkInDate: '2046-02-01', plannedCheckOutDate: '2046-03-01' },
      userId,
    );
  });

  it('warns, without refusing, when the unit is for the other gender', async () => {
    await db
      .update(candidates)
      .set({ gender: 'female' })
      .where(and(eq(candidates.roomId, db.roomId), eq(candidates.id, anna)));
    const { warnings } = await checkIn(db, { bedId: bed1, candidateId: anna, checkInDate: '2046-01-01' }, userId);
    expect(warnings).toEqual(['genderMismatch']);
  });

  it('starts the charge history on the check-in day', async () => {
    const { stay } = await checkIn(
      db,
      {
        bedId: bed1,
        candidateId: ravi,
        checkInDate: '2046-01-01',
        charge: { payer: 'worker', monthlyMinor: 150000, currency: 'MDL' },
      },
      userId,
    );
    await setCharge(db, stay.id, '2046-06-01', { payer: 'employer', monthlyMinor: 200000, currency: 'MDL' }, userId);
    const charges = await db
      .select()
      .from(housingStayCharges)
      .where(and(eq(housingStayCharges.roomId, db.roomId), eq(housingStayCharges.stayId, stay.id)));
    expect(charges.map((c) => [c.fromDate, c.payer, c.monthlyMinor])).toEqual([
      ['2046-01-01', 'worker', 150000],
      ['2046-06-01', 'employer', 200000],
    ]);
  });
});

describe('status on a date', () => {
  it('is occupied for a long stay and soon free near its planned end', async () => {
    await checkIn(
      db,
      { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01', plannedCheckOutDate: '2047-01-01' },
      userId,
    );
    expect((await stateOf(bed1, '2046-06-01')).status).toBe('occupied');
    expect((await stateOf(bed1, '2046-12-10')).status).toBe('soon_free');
    expect((await stateOf(bed1, '2046-12-10', 7)).status).toBe('occupied');
    expect((await stateOf(bed1, '2047-01-01')).status).toBe('free');
  });

  it('a stay with no planned end is occupied, never soon free', async () => {
    await checkIn(db, { bedId: bed1, candidateId: ravi, checkInDate: '2044-01-01' }, userId);
    expect((await stateOf(bed1, '2048-01-01')).status).toBe('occupied');
  });

  it('a blocked bed is unavailable, an empty one free', async () => {
    await addBlock(db, { bedId: bed2, fromDate: '2046-03-01', reason: 'ремонт' }, userId);
    expect((await stateOf(bed2, '2046-02-28')).status).toBe('free');
    expect((await stateOf(bed2, '2046-03-01')).status).toBe('unavailable');
    await endBlock(db, (await stateOf(bed2, '2046-03-01')).block!.id, '2046-04-01', userId);
    expect((await stateOf(bed2, '2046-04-01')).status).toBe('free');
  });
});

describe('bookings', () => {
  it('books a bed from the day it frees up, and not a day earlier', async () => {
    await checkIn(
      db,
      { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01', plannedCheckOutDate: '2046-07-01' },
      userId,
    );
    await expect(createBooking(db, { bedId: bed1, candidateId: anna, fromDate: '2046-06-20' }, userId)).rejects.toThrow(
      'housing.errors.bedOccupied',
    );
    await createBooking(db, { bedId: bed1, candidateId: anna, fromDate: '2046-07-01' }, userId);
    const state = await stateOf(bed1, '2046-06-15');
    expect(state.status).toBe('soon_free');
    expect(state.nextBooking?.fromDate).toBe('2046-07-01');
    expect((await stateOf(bed1, '2046-07-01')).status).toBe('reserved');
  });

  it('does not let the current resident stay past a booking', async () => {
    const { stay } = await checkIn(
      db,
      { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01', plannedCheckOutDate: '2046-07-01' },
      userId,
    );
    await createBooking(db, { bedId: bed1, guestName: 'Новый работник', fromDate: '2046-07-01' }, userId);
    await expect(setPlannedCheckOut(db, stay.id, '2046-08-01', userId)).rejects.toThrow('housing.errors.bedBooked');
    await expect(setPlannedCheckOut(db, stay.id, null, userId)).rejects.toThrow('housing.errors.bedBooked');
    await expect(checkOut(db, stay.id, '2046-07-02', userId)).rejects.toThrow('housing.errors.bedBooked');
  });

  it('refuses two bookings over the same days', async () => {
    await createBooking(db, { bedId: bed2, guestName: 'А', fromDate: '2046-03-01', toDate: '2046-04-01' }, userId);
    await expect(
      createBooking(db, { bedId: bed2, guestName: 'Б', fromDate: '2046-03-31' }, userId),
    ).rejects.toThrow('housing.errors.bedBooked');
    await createBooking(db, { bedId: bed2, guestName: 'Б', fromDate: '2046-04-01' }, userId);
  });

  it('needs exactly one of candidate and guest name', async () => {
    await expect(createBooking(db, { bedId: bed2, fromDate: '2046-03-01' }, userId)).rejects.toThrow(
      'housing.errors.bookingWho',
    );
    await expect(
      createBooking(db, { bedId: bed2, candidateId: ravi, guestName: 'X', fromDate: '2046-03-01' }, userId),
    ).rejects.toThrow('housing.errors.bookingWho');
  });

  it('turns the own booking into the stay on check-in, and blocks others', async () => {
    const { booking } = await createBooking(db, { bedId: bed2, candidateId: anna, fromDate: '2046-03-01' }, userId);
    await expect(checkIn(db, { bedId: bed2, candidateId: ravi, checkInDate: '2046-03-05' }, userId)).rejects.toThrow(
      'housing.errors.bedBooked',
    );
    const { stay } = await checkIn(db, { bedId: bed2, candidateId: anna, checkInDate: '2046-03-01' }, userId);
    const [row] = await db
      .select()
      .from(housingBookings)
      .where(and(eq(housingBookings.roomId, db.roomId), eq(housingBookings.id, booking.id)));
    expect(row.status).toBe('checked_in');
    expect(row.stayId).toBe(stay.id);
  });

  it('a cancelled booking frees the bed', async () => {
    const { booking } = await createBooking(db, { bedId: bed2, guestName: 'Гость', fromDate: '2046-03-01' }, userId);
    await cancelBooking(db, booking.id, 'передумал', userId);
    await checkIn(db, { bedId: bed2, candidateId: ravi, checkInDate: '2046-03-01' }, userId);
    await expect(cancelBooking(db, booking.id, null, userId)).rejects.toThrow('housing.errors.bookingClosed');
  });
});

describe('changes to a stay', () => {
  it('tells the location manager when the planned check-out changes', async () => {
    const { stay } = await checkIn(
      db,
      { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01', plannedCheckOutDate: '2046-07-01' },
      userId,
    );
    await setPlannedCheckOut(db, stay.id, '2047-01-01', userId);
    const events = await db.select().from(housingEvents).where(eq(housingEvents.roomId, db.roomId));
    expect(events).toMatchObject([{ type: 'checkout_changed', userId, stayId: stay.id, date: '2047-01-01' }]);
  });

  it('moves a person to another bed, keeping the planned date and the charge', async () => {
    const { stay } = await checkIn(
      db,
      {
        bedId: bed1,
        candidateId: ravi,
        checkInDate: '2046-01-01',
        plannedCheckOutDate: '2047-01-01',
        charge: { payer: 'employer', monthlyMinor: 100000, currency: 'EUR' },
      },
      userId,
    );
    const { stay: moved } = await moveStay(db, stay.id, { bedId: bed2, date: '2046-05-01' }, userId);
    expect(moved).toMatchObject({ bedId: bed2, checkInDate: '2046-05-01', plannedCheckOutDate: '2047-01-01' });
    expect(moved.movedFromStayId).toBe(stay.id);
    expect((await stateOf(bed1, '2046-05-01')).status).toBe('free');
    expect((await stateOf(bed2, '2046-05-01')).stay?.candidateId).toBe(ravi);
    const [charge] = await db
      .select()
      .from(housingStayCharges)
      .where(and(eq(housingStayCharges.roomId, db.roomId), eq(housingStayCharges.stayId, moved.id)));
    expect(charge).toMatchObject({ payer: 'employer', monthlyMinor: 100000, currency: 'EUR' });
  });

  it('checks out early and frees the bed from that day', async () => {
    const { stay } = await checkIn(db, { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01' }, userId);
    await checkOut(db, stay.id, '2046-02-15', userId);
    expect((await stateOf(bed1, '2046-02-15')).status).toBe('free');
    await expect(checkOut(db, stay.id, '2046-03-01', userId)).rejects.toThrow('housing.errors.stayEnded');
  });
});

describe('rooms (separate data sets)', () => {
  it('does not see a bed of another room', async () => {
    const { createRoom } = await import('@/features/rooms/service');
    const { inRoom } = await import('@/db');
    const other = await createRoom(db, 'Другая');
    const otherDb = inRoom(db, other.id);
    await expect(checkIn(otherDb, { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01' }, userId)).rejects.toThrow(
      'housing.errors.bedNotFound',
    );
  });
});

describe('a stay past its planned check-out', () => {
  it('keeps the bed until it is checked out, and nobody else gets in', async () => {
    const day = (n: number) => addDays(today(), n);
    const { stay } = await checkIn(
      db,
      { bedId: bed1, candidateId: ravi, checkInDate: day(-200), plannedCheckOutDate: day(-5) },
      userId,
    );
    const state = await stateOf(bed1, today());
    expect(state).toMatchObject({ status: 'occupied', overdue: true });
    await expect(checkIn(db, { bedId: bed1, candidateId: anna, checkInDate: today() }, userId)).rejects.toThrow(
      'housing.errors.bedOccupied',
    );
    // Booking from tomorrow is fine: the person is expected to leave.
    await createBooking(db, { bedId: bed1, candidateId: anna, fromDate: day(1) }, userId);
    await checkOut(db, stay.id, today(), userId);
    await checkIn(db, { bedId: bed1, candidateId: anna, checkInDate: today() }, userId);
  });
});

describe('review fixes', () => {
  const day = (n: number) => addDays(today(), n);

  it('refuses a past stay that is still open where a later one already lives', async () => {
    await checkIn(db, { bedId: bed2, candidateId: ravi, checkInDate: day(-2) }, userId);
    // Ended on paper five days ago but not checked out: it would hold the bed until tomorrow.
    await expect(
      checkIn(db, { bedId: bed2, candidateId: anna, checkInDate: day(-10), plannedCheckOutDate: day(-5) }, userId),
    ).rejects.toThrow();
    const stays = await db
      .select()
      .from(housingStays)
      .where(and(eq(housingStays.roomId, db.roomId), eq(housingStays.bedId, bed2)));
    expect(stays).toHaveLength(1);
  });

  it('a move after the planned date leaves the new stay open-ended', async () => {
    const { stay } = await checkIn(
      db,
      { bedId: bed1, candidateId: ravi, checkInDate: day(-100), plannedCheckOutDate: day(-5) },
      userId,
    );
    const { stay: moved } = await moveStay(db, stay.id, { bedId: bed2, date: day(-1) }, userId);
    expect(moved).toMatchObject({ bedId: bed2, plannedCheckOutDate: null, plannedCheckOutSource: null });
  });

  it('a move keeps charge changes already set for later', async () => {
    const { stay } = await checkIn(
      db,
      { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01', charge: { payer: 'worker', monthlyMinor: 1000, currency: 'MDL' } },
      userId,
    );
    await setCharge(db, stay.id, '2046-06-01', { payer: 'employer', monthlyMinor: 2000, currency: 'MDL' }, userId);
    const { stay: moved } = await moveStay(db, stay.id, { bedId: bed2, date: '2046-03-01' }, userId);
    const charges = await db
      .select()
      .from(housingStayCharges)
      .where(and(eq(housingStayCharges.roomId, db.roomId), eq(housingStayCharges.stayId, moved.id)));
    expect(charges.map((c) => [c.fromDate, c.payer, c.monthlyMinor]).sort()).toEqual([
      ['2046-03-01', 'worker', 1000],
      ['2046-06-01', 'employer', 2000],
    ]);
  });

  it('does not delete a candidate who has lived or is booked somewhere', async () => {
    const { deleteCandidate } = await import('@/features/candidates/service');
    await checkIn(db, { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01' }, userId);
    await createBooking(db, { bedId: bed2, candidateId: anna, fromDate: '2046-01-01' }, userId);
    await expect(deleteCandidate(db, ravi)).rejects.toThrow('candidates.errors.hasRecords');
    await expect(deleteCandidate(db, anna)).rejects.toThrow('candidates.errors.hasRecords');
  });
});

describe('booking several beds at once', () => {
  it('books all the picked beds for the same days', async () => {
    const booked = await createBookings(
      db,
      { fromDate: '2046-03-01', toDate: null, items: [{ bedId: bed1, candidateId: ravi }, { bedId: bed2, guestName: 'Гость' }] },
      userId,
    );
    expect(booked.map((b) => [b.bedId, b.candidateId, b.guestName])).toEqual([
      [bed1, ravi, null],
      [bed2, null, 'Гость'],
    ]);
  });

  it('books none when one bed is taken, and names that bed', async () => {
    await checkIn(db, { bedId: bed2, candidateId: anna, checkInDate: '2046-01-01' }, userId);
    await expect(
      createBookings(
        db,
        { fromDate: '2046-03-01', items: [{ bedId: bed1, candidateId: ravi }, { bedId: bed2, guestName: 'Гость' }] },
        userId,
      ),
    ).rejects.toMatchObject({ field: `bed_${bed2}` });
    expect(await db.select().from(housingBookings).where(eq(housingBookings.roomId, db.roomId))).toEqual([]);
  });

  it('refuses one person on two beds, and an empty pick', async () => {
    await expect(
      createBookings(db, { fromDate: '2046-03-01', items: [{ bedId: bed1, candidateId: ravi }, { bedId: bed2, candidateId: ravi }] }, userId),
    ).rejects.toMatchObject({ key: 'housing.errors.candidateHasBooking', field: `candidate_${bed2}` });
    await expect(createBookings(db, { fromDate: '2046-03-01', items: [] }, userId)).rejects.toThrow('housing.errors.bookingNone');
  });
});

describe('screens add up', () => {
  it('counts every bed once, by location and in total', async () => {
    await checkIn(db, { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01' }, userId);
    await createUnit(db, { propertyId, number: '2', kind: 'mixed', bedCount: 3 }, userId);
    const overview = await housingOverview(db, '2046-02-01', 30);
    expect(overview.total).toMatchObject({ total: 5, occupied: 1, free: 4 });
    const sum = overview.locations.reduce((n, l) => n + l.counts.total, 0);
    expect(sum).toBe(overview.total.total);
    expect(overview.locations[0].properties[0].counts.total).toBe(5);
  });

  it('finds places that fit a group in one unit first', async () => {
    await checkIn(db, { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01' }, userId);
    const [option] = await findPlaces(db, { count: 1, fromDate: '2046-03-01', toDate: null });
    expect(option.free).toBe(1);
    expect(option.units[0].bedIds).toEqual([bed2]);
    expect(option.oneUnit).toBe(true);
    const [none] = await findPlaces(db, { count: 2, fromDate: '2046-03-01', toDate: null });
    expect(none.oneUnit).toBe(false);
  });
});
