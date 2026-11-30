import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { housingBeds } from '@/db/schema';
import { createCandidate } from '@/features/candidates/service';
import { listReminders } from '@/features/deadlines/reminders';
import { createUser } from '@/features/settings/service';
import { createTestDb } from '@/test/db';
import { createLease } from './leases';
import { checkIn, createBooking, createLocation, createProperty, createUnit } from './service';

let db: Db;
let userId: number;
let ravi: number;
let anna: number;
let propertyId: number;
let bed1: number;
let bed2: number;

beforeEach(async () => {
  db = await createTestDb();
  userId = (await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' })).id;
  ravi = (await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, userId)).id;
  anna = (await createCandidate(db, { firstName: 'Anna', lastName: 'Petrova', country: 'UA' }, userId)).id;
  const location = await createLocation(db, { name: 'Кишинёв' }, userId);
  propertyId = (await createProperty(db, { locationId: location.id, name: 'Дом', ownership: 'lease_whole' }, userId)).id;
  const unitId = (await createUnit(db, { propertyId, number: '1', kind: 'mixed', bedCount: 2 }, userId)).id;
  [bed1, bed2] = (
    await db
      .select({ id: housingBeds.id })
      .from(housingBeds)
      .where(and(eq(housingBeds.roomId, db.roomId), eq(housingBeds.unitId, unitId)))
  ).map((r) => r.id);
});

describe('housing reminders', () => {
  it('lists planned check-outs, arrivals and the lease notice day', async () => {
    await checkIn(db, { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01', plannedCheckOutDate: '2046-03-10' }, userId);
    await createBooking(db, { bedId: bed2, candidateId: anna, fromDate: '2046-03-05' }, userId);
    await createLease(
      db,
      { propertyId, landlordName: 'Иванов', startDate: '2045-01-01', endDate: '2046-06-01', noticeDays: 30, monthlyMinor: 1, currency: 'EUR' },
      userId,
    );
    const all = await listReminders(db, { today: '2046-03-01', horizonDays: null });
    const housing = all.filter((r) => ['checkout', 'arrival', 'lease'].includes(r.source));
    expect(housing.map((r) => [r.source, r.dueDate, r.candidateId])).toEqual([
      ['arrival', '2046-03-05', anna],
      ['checkout', '2046-03-10', ravi],
      ['lease', '2046-05-02', null],
    ]);
    expect(housing[1].place).toMatchObject({ propertyId, unitNumber: '1', bedNumber: '1' });
    expect(housing[2].leaseEnd).toBe('2046-06-01');
  });

  it('shows a passed planned check-out as overdue and drops an ended lease', async () => {
    await checkIn(db, { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01', plannedCheckOutDate: '2046-02-01' }, userId);
    await createLease(
      db,
      { propertyId, landlordName: 'Иванов', startDate: '2045-01-01', endDate: '2046-02-01', monthlyMinor: 1, currency: 'EUR' },
      userId,
    );
    const overdue = await listReminders(db, { today: '2046-03-01', horizonDays: -1 });
    expect(overdue.map((r) => [r.source, r.daysLeft])).toEqual([['checkout', -28]]);
  });

  it('keeps only the candidate’s own items on their card', async () => {
    await checkIn(db, { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01', plannedCheckOutDate: '2046-03-10' }, userId);
    await createBooking(db, { bedId: bed2, candidateId: anna, fromDate: '2046-03-05' }, userId);
    const own = await listReminders(db, { today: '2046-03-01', horizonDays: null, candidateId: ravi });
    expect(own.map((r) => r.source)).toEqual(['checkout']);
  });
});
