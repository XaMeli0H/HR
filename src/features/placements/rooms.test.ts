import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { changeStage, createCandidate } from '@/features/candidates/service';
import { createEmployer } from '@/features/employers/service';
import { createUser } from '@/features/settings/service';
import { createVacancy } from '@/features/vacancies/service';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import {
  cancelPlacement,
  createPlacement,
  endPlacement,
  getActivePlacement,
  listPlacements,
  reopenPlacement,
  revertStart,
  updatePlacement,
  type Placement,
} from './service';

let a: Db;
let b: Db;
let candidateA: number;
let vacancyA: number;
let candidateB: number;
let vacancyB: number;
let userA: number;

const terms = { salaryMinor: 1_200_000, currency: 'MDL' as const, commissionBps: 1000, agreedAt: '2026-11-01' };

async function room(db: Db, login: string) {
  const userId = (await createUser(db, { login, name: login, password: 'password1' })).id;
  const candidateId = (await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, userId)).id;
  const employerId = (await createEmployer(db, { name: 'Kaufland' })).id;
  const vacancyId = (await createVacancy(db, { employerId, title: 'Picker', salaryMinor: 1_200_000, defaultCommissionBps: 1000 }))
    .id;
  return { userId, candidateId, vacancyId };
}

beforeEach(async () => {
  const base = await createBaseTestDb();
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
  ({ userId: userA, candidateId: candidateA, vacancyId: vacancyA } = await room(a, 'anna'));
  ({ candidateId: candidateB, vacancyId: vacancyB } = await room(b, 'boris'));
});

async function listA(): Promise<Placement[]> {
  return listPlacements(a);
}

describe('placements of another room', () => {
  it('cannot be created for a candidate or a vacancy of another room', async () => {
    await expect(createPlacement(b, { candidateId: candidateA, vacancyId: vacancyB, ...terms })).rejects.toMatchObject({
      key: 'candidates.errors.notFound',
    });
    await expect(createPlacement(b, { candidateId: candidateB, vacancyId: vacancyA, ...terms })).rejects.toMatchObject({
      key: 'placements.errors.vacancyNotFound',
    });
    expect(await listPlacements(a)).toEqual([]);
    expect(await listPlacements(b)).toEqual([]);
  });

  it('are not listed or found', async () => {
    await createPlacement(a, { candidateId: candidateA, vacancyId: vacancyA, ...terms });
    expect(await listPlacements(b)).toEqual([]);
    expect(await listPlacements(b, { candidateId: candidateA })).toEqual([]);
    expect(await listPlacements(b, { vacancyId: vacancyA })).toEqual([]);
    expect(await getActivePlacement(b, candidateA)).toBeNull();
    expect(await getActivePlacement(a, candidateA)).not.toBeNull();
  });

  it('an active placement in one room does not block the other room', async () => {
    await createPlacement(a, { candidateId: candidateA, vacancyId: vacancyA, ...terms });
    await expect(createPlacement(b, { candidateId: candidateB, vacancyId: vacancyB, ...terms })).resolves.toMatchObject({
      status: 'agreed',
    });
  });

  it('an agreed placement cannot be changed or cancelled from another room', async () => {
    const p = await createPlacement(a, { candidateId: candidateA, vacancyId: vacancyA, ...terms });
    const before = await listA();
    const notFound = { key: 'placements.errors.notFound' };
    await expect(updatePlacement(b, p.id, { ...terms, salaryMinor: 1 })).rejects.toMatchObject(notFound);
    await expect(cancelPlacement(b, p.id)).rejects.toMatchObject(notFound);
    await expect(endPlacement(b, p.id, '2026-12-01')).rejects.toMatchObject(notFound);
    await expect(revertStart(b, p.id)).rejects.toMatchObject(notFound);
    await expect(reopenPlacement(b, p.id)).rejects.toMatchObject(notFound);
    expect(await listA()).toEqual(before);
  });

  it('a working or ended placement cannot be ended, reverted or reopened from another room', async () => {
    const p = await createPlacement(a, { candidateId: candidateA, vacancyId: vacancyA, ...terms, startDate: '2026-11-10' });
    await changeStage(a, { candidateId: candidateA, toStage: 'working' }, userA);
    const notFound = { key: 'placements.errors.notFound' };

    let before = await listA();
    expect(before[0].status).toBe('working');
    await expect(endPlacement(b, p.id, '2026-11-20')).rejects.toMatchObject(notFound);
    await expect(revertStart(b, p.id)).rejects.toMatchObject(notFound);
    await expect(updatePlacement(b, p.id, { ...terms, startDate: '2026-11-10' })).rejects.toMatchObject(notFound);
    expect(await listA()).toEqual(before);

    await endPlacement(a, p.id, '2026-11-20');
    before = await listA();
    await expect(reopenPlacement(b, p.id)).rejects.toMatchObject(notFound);
    expect(await listA()).toEqual(before);
  });
});
