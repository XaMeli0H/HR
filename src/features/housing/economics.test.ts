import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { housingBeds } from '@/db/schema';
import { createCandidate } from '@/features/candidates/service';
import { createUser } from '@/features/settings/service';
import { createTestDb } from '@/test/db';
import { housingEconomics } from './economics';
import { housingOverview } from './queries';
import { addCost, createLease } from './leases';
import { addBlock, checkIn, checkOut, createLocation, createProperty, createUnit } from './service';

let db: Db;
let userId: number;
let propertyId: number;
let beds: { bedId: number; unitId: number; propertyId: number }[];

beforeEach(async () => {
  db = await createTestDb();
  userId = (await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' })).id;
  const location = await createLocation(db, { name: 'Кишинёв', managerUserId: userId }, userId);
  propertyId = (await createProperty(db, { locationId: location.id, name: 'Дом', ownership: 'lease_whole' }, userId)).id;
  const unitId = (await createUnit(db, { propertyId, number: '1', kind: 'male', bedCount: 2 }, userId)).id;
  const rows = await db
    .select({ bedId: housingBeds.id })
    .from(housingBeds)
    .where(and(eq(housingBeds.roomId, db.roomId), eq(housingBeds.unitId, unitId)));
  beds = rows.map((r) => ({ bedId: r.bedId, unitId, propertyId }));
});

describe('money of the month', () => {
  it('counts place cost, losses on free bed-days and the lease ending', async () => {
    await createLease(
      db,
      { propertyId, landlordName: 'Ion', startDate: '2026-01-01', endDate: '2026-10-31', noticeDays: 30, monthlyMinor: 600000, currency: 'MDL' },
      userId,
    );
    await addCost(db, { propertyId, period: '2026-09', category: 'utilities', amountMinor: 60000, currency: 'MDL' }, userId);
    const ravi = (await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, userId)).id;
    const { stay } = await checkIn(db, { bedId: beds[0].bedId, candidateId: ravi, checkInDate: '2026-09-01', plannedCheckOutDate: null }, userId);
    await checkOut(db, stay.id, '2026-09-16', userId);
    await addBlock(db, { bedId: beds[1].bedId, fromDate: '2026-09-21', toDate: '2026-09-26', reason: 'ремонт' }, userId);

    const e = await housingEconomics(db, beds, '2026-09-15');
    expect(e.daysInMonth).toBe(30);
    expect(e.occupiedDays).toBe(15);
    expect(e.unavailableDays).toBe(5);
    expect(e.freeDays).toBe(40);
    // 6000 rent + 600 utilities for 2 beds; 40 of 60 bed-days were free
    expect(e.money).toEqual([{ currency: 'MDL', costMinor: 660000, beds: 2, placeMinor: 330000, lossMinor: 440000 }]);
    expect(e.leasesEnding).toEqual([expect.objectContaining({ propertyId, endDate: '2026-10-31', noticeDate: '2026-10-01' })]);
  });

  it('prorates rent by the days a lease covers in the month', async () => {
    await createLease(
      db,
      { propertyId, landlordName: 'Ion', startDate: '2026-09-16', monthlyMinor: 300000, currency: 'EUR' },
      userId,
    );
    const e = await housingEconomics(db, beds, '2026-09-01');
    expect(e.money[0]).toMatchObject({ currency: 'EUR', costMinor: 150000, placeMinor: 75000, lossMinor: 150000 });
  });

  it('spreads a lease of one unit over that unit only', async () => {
    const unit2 = (await createUnit(db, { propertyId, number: '2', kind: 'male', bedCount: 2 }, userId)).id;
    const rows = await db
      .select({ bedId: housingBeds.id })
      .from(housingBeds)
      .where(and(eq(housingBeds.roomId, db.roomId), eq(housingBeds.unitId, unit2)));
    const all = [...beds, ...rows.map((r) => ({ bedId: r.bedId, unitId: unit2, propertyId }))];
    await createLease(db, { propertyId, unitId: unit2, landlordName: 'Ion', startDate: '2026-01-01', monthlyMinor: 300000, currency: 'MDL' }, userId);
    const ravi = (await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, userId)).id;
    // The leased unit is full the whole month; the free unit 1 must not count as lost rent.
    await checkIn(db, { bedId: rows[0].bedId, candidateId: ravi, checkInDate: '2026-08-01', plannedCheckOutDate: null }, userId);
    const anna = (await createCandidate(db, { firstName: 'Anna', lastName: 'P', country: 'UA' }, userId)).id;
    await checkIn(db, { bedId: rows[1].bedId, candidateId: anna, checkInDate: '2026-08-01', plannedCheckOutDate: null }, userId);
    const e = await housingEconomics(db, all, '2026-09-10');
    expect(e.money).toEqual([{ currency: 'MDL', costMinor: 300000, beds: 4, placeMinor: 75000, lossMinor: 0 }]);
  });

  it('is empty without beds', async () => {
    expect((await housingEconomics(db, [], '2026-09-01')).money).toEqual([]);
  });
});

describe('overview filters', () => {
  it('narrows by ownership and bed status and hides what has no matching beds', async () => {
    const [location] = await housingOverview(db, '2026-09-01', 30).then((o) => o.locations);
    const own = (await createProperty(db, { locationId: location.id, name: 'Свой', ownership: 'own' }, userId)).id;
    await createUnit(db, { propertyId: own, number: '1', kind: 'female', bedCount: 3 }, userId);
    const ravi = (await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, userId)).id;
    await checkIn(db, { bedId: beds[0].bedId, candidateId: ravi, checkInDate: '2026-09-01', plannedCheckOutDate: null }, userId);

    expect((await housingOverview(db, '2026-09-02', 30)).total.total).toBe(5);
    const owned = await housingOverview(db, '2026-09-02', 30, { ownership: 'own' });
    expect(owned.total.total).toBe(3);
    expect(owned.locations[0].properties.map((p) => p.id)).toEqual([own]);
    const occupied = await housingOverview(db, '2026-09-02', 30, { status: 'occupied' });
    expect(occupied.total).toMatchObject({ total: 1, occupied: 1 });
    expect(occupied.locations[0].properties.map((p) => p.id)).toEqual([propertyId]);
    // money still sees every bed of the shown property
    expect(occupied.propertyBeds.map((v) => v.bedId).sort()).toEqual(beds.map((b) => b.bedId).sort());
    expect((await housingOverview(db, '2026-09-02', 30, { kind: 'female', status: 'occupied' })).locations).toEqual([]);
  });
});
