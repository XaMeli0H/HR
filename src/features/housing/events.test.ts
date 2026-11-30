import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { housingBeds, housingStays } from '@/db/schema';
import { createCandidate } from '@/features/candidates/service';
import { addDocument, deleteDocument } from '@/features/documents/service';
import { createUser } from '@/features/settings/service';
import { createTestDb } from '@/test/db';
import { countUnreadHousingEvents, listHousingEvents, markHousingEventsRead } from './events';
import { checkIn, createBooking, createLocation, createProperty, createUnit, syncPlannedCheckOut } from './service';

let db: Db;
let root: string;
let managerId: number;
let otherId: number;
let ravi: number;
let anna: number;
let bed1: number;

const permit = (candidateId: number, expiresAt: string) =>
  addDocument(
    db,
    { candidateId, type: 'work_permit', fileName: 'permit.pdf', bytes: new TextEncoder().encode('%PDF-1.4\n'), expiresAt },
    managerId,
  );

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'hr-housing-events-'));
  process.env.HR_UPLOAD_DIR = root;
  db = await createTestDb();
  managerId = (await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' })).id;
  otherId = (await createUser(db, { login: 'other', name: 'Other', password: 'password1' })).id;
  ravi = (await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, managerId)).id;
  anna = (await createCandidate(db, { firstName: 'Anna', lastName: 'Petrova', country: 'UA' }, managerId)).id;
  const location = await createLocation(db, { name: 'Кишинёв', managerUserId: managerId }, managerId);
  const propertyId = (await createProperty(db, { locationId: location.id, name: 'Дом', ownership: 'own' }, managerId)).id;
  const unitId = (await createUnit(db, { propertyId, number: '1', kind: 'mixed', bedCount: 1 }, managerId)).id;
  [bed1] = (
    await db
      .select({ id: housingBeds.id })
      .from(housingBeds)
      .where(and(eq(housingBeds.roomId, db.roomId), eq(housingBeds.unitId, unitId)))
  ).map((r) => r.id);
});

afterEach(async () => {
  delete process.env.HR_UPLOAD_DIR;
  await rm(root, { recursive: true, force: true });
});

const plannedOf = async (stayId: number) =>
  (await db.select().from(housingStays).where(and(eq(housingStays.roomId, db.roomId), eq(housingStays.id, stayId))))[0]
    .plannedCheckOutDate;

describe('planned check-out sync and the manager feed', () => {
  it('moves the date when the bed is free and tells the manager', async () => {
    const first = await permit(ravi, '2046-04-01');
    await permit(ravi, '2046-06-01');
    const { stay } = await checkIn(db, { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01' }, managerId);
    expect(stay.plannedCheckOutDate).toBe('2046-04-01');
    await deleteDocument(db, first.id);
    await syncPlannedCheckOut(db, ravi);
    expect(await plannedOf(stay.id)).toBe('2046-06-01');
    const [event] = await listHousingEvents(db, managerId);
    expect(event).toMatchObject({ type: 'checkout_changed', date: '2046-06-01', candidateId: ravi, read: false });
    expect(await listHousingEvents(db, otherId)).toEqual([]);
  });

  it('keeps the date when the bed is booked after it, and reports a conflict', async () => {
    const first = await permit(ravi, '2046-04-01');
    await permit(ravi, '2046-06-01');
    const { stay } = await checkIn(db, { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01' }, managerId);
    await createBooking(db, { bedId: bed1, candidateId: anna, fromDate: '2046-04-01' }, managerId);
    await deleteDocument(db, first.id);
    await syncPlannedCheckOut(db, ravi);
    expect(await plannedOf(stay.id)).toBe('2046-04-01');
    const events = await listHousingEvents(db, managerId);
    expect(events.map((e) => [e.type, e.date])).toEqual([['checkout_conflict', '2046-06-01']]);

    expect(await countUnreadHousingEvents(db, managerId)).toBe(1);
    await markHousingEventsRead(db, managerId);
    expect(await countUnreadHousingEvents(db, managerId)).toBe(0);
  });

  it('leaves a date cleared by hand alone', async () => {
    await permit(ravi, '2046-04-01');
    const { stay } = await checkIn(
      db,
      { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01', plannedCheckOutDate: null },
      managerId,
    );
    expect(stay).toMatchObject({ plannedCheckOutDate: null, plannedCheckOutSource: 'manual' });
    await permit(ravi, '2046-06-01');
    await syncPlannedCheckOut(db, ravi);
    expect(await plannedOf(stay.id)).toBeNull();
  });

  it('clears an automatic date whose source is gone, and tells the manager', async () => {
    const only = await permit(ravi, '2046-04-01');
    const { stay } = await checkIn(db, { bedId: bed1, candidateId: ravi, checkInDate: '2046-01-01' }, managerId);
    expect(stay.plannedCheckOutDate).toBe('2046-04-01');
    await deleteDocument(db, only.id);
    await syncPlannedCheckOut(db, ravi);
    expect(await plannedOf(stay.id)).toBeNull();
    const events = await listHousingEvents(db, managerId);
    expect(events.map((e) => e.type)).toEqual(['checkout_cleared']);
  });
});
