import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, createDb, inRoom, type BaseDb, type Db } from '@/db';
import { migrate } from '@/db/migrate';
import { housingBeds, housingStays, rooms } from '@/db/schema';
import { createCandidate } from '@/features/candidates/service';
import { createUser } from '@/features/settings/service';
import { checkIn, createBooking, createLocation, createProperty, createUnit } from './service';

/*
 * Requests at the same moment against one database file, as the server gets them: of several
 * check-ins or bookings on one bed exactly one gets through, the rest get a clear refusal
 * (not "database is locked").
 */

let dir: string;
let first: BaseDb;
let a: Db;
let bedId: number;
let people: number[];
let userId: number;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'hr-housing-race-'));
  const url = `file:${path.join(dir, 'hr.db')}`;
  first = createDb(url);
  await migrate(first);
  const [room] = await first.insert(rooms).values({ name: 'Room' }).returning();
  a = inRoom(first, room.id);
  userId = (await createUser(a, { login: 'boss', name: 'Boss', password: 'password1' })).id;
  people = [];
  for (const name of ['Ravi', 'Anna', 'Omar', 'Lena']) {
    people.push((await createCandidate(a, { firstName: name, lastName: 'X', country: 'IN' }, userId)).id);
  }
  const location = await createLocation(a, { name: 'Кишинёв' }, userId);
  const propertyId = (await createProperty(a, { locationId: location.id, name: 'Дом', ownership: 'own' }, userId)).id;
  const unitId = (await createUnit(a, { propertyId, number: '1', kind: 'mixed', bedCount: 1 }, userId)).id;
  [{ id: bedId }] = await a
    .select({ id: housingBeds.id })
    .from(housingBeds)
    .where(and(eq(housingBeds.roomId, a.roomId), eq(housingBeds.unitId, unitId)));
});

afterEach(async () => {
  closeDb(first);
  await rm(dir, { recursive: true, force: true });
});

describe('two requests at the same moment', () => {
  it('put only one person on a bed', async () => {
    const results = await Promise.allSettled([
      checkIn(a, { bedId, candidateId: people[0], checkInDate: '2046-01-01' }, userId),
      checkIn(a, { bedId, candidateId: people[1], checkInDate: '2046-01-01' }, userId),
      checkIn(a, { bedId, candidateId: people[2], checkInDate: '2046-01-05' }, userId),
      checkIn(a, { bedId, candidateId: people[3], checkInDate: '2046-01-03' }, userId),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results) if (r.status === 'rejected') expect(String(r.reason)).toMatch(/housing\.errors\./);
    const stays = await a
      .select()
      .from(housingStays)
      .where(and(eq(housingStays.roomId, a.roomId), eq(housingStays.bedId, bedId)));
    expect(stays).toHaveLength(1);
  });

  it('give one booking for the same days', async () => {
    const results = await Promise.allSettled([
      createBooking(a, { bedId, candidateId: people[0], fromDate: '2046-02-01', toDate: '2046-03-01' }, userId),
      createBooking(a, { bedId, candidateId: people[1], fromDate: '2046-02-10', toDate: '2046-02-20' }, userId),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    for (const r of results) if (r.status === 'rejected') expect(String(r.reason)).toMatch(/housing\.errors\./);
  });
});
