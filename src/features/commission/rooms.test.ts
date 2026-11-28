import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { changeStage, createCandidate } from '@/features/candidates/service';
import { createEmployer } from '@/features/employers/service';
import { createPlacement } from '@/features/placements/service';
import { createUser } from '@/features/settings/service';
import { createVacancy } from '@/features/vacancies/service';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import {
  commissionTotals,
  generateAccruals,
  generateAllAccruals,
  listAccruals,
  markReceived,
  unmarkReceived,
  updateAccrual,
} from './service';

let a: Db;
let b: Db;
let candidateId: number;
let placementId: number;

beforeEach(async () => {
  const base = await createBaseTestDb();
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
  const userId = (await createUser(a, { login: 'anna', name: 'Anna', password: 'password1' })).id;
  candidateId = (await createCandidate(a, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, userId)).id;
  const employerId = (await createEmployer(a, { name: 'Kaufland' })).id;
  const vacancyId = (
    await createVacancy(a, { employerId, title: 'Picker', salaryMinor: 1_200_000, defaultCommissionBps: 1000 })
  ).id;
  placementId = (await createPlacement(a, { candidateId, vacancyId, agreedAt: '2026-11-01', startDate: '2026-11-10' })).id;
  await changeStage(a, { candidateId, toStage: 'working' }, userId);
});

describe('commission of another room', () => {
  it('accruals are not generated from another room', async () => {
    await expect(generateAccruals(b, placementId, '2027-01')).rejects.toMatchObject({ key: 'placements.errors.notFound' });
    expect(await generateAllAccruals(b, '2027-01')).toBe(0);
    expect(await listAccruals(a)).toEqual([]);
    expect(await generateAllAccruals(a, '2027-01')).toBe(3);
  });

  it('accruals are not listed or summed in another room', async () => {
    await generateAccruals(a, placementId, '2027-01');
    const [first] = await listAccruals(a);
    await markReceived(a, first.id, '2026-12-05');
    expect(await listAccruals(b)).toEqual([]);
    expect(await listAccruals(b, { placementId })).toEqual([]);
    expect(await listAccruals(b, { period: '2026-11' })).toEqual([]);
    expect(await listAccruals(b, { period: '2026-11', status: 'received' })).toEqual([]);
    expect(await commissionTotals(b, candidateId)).toEqual({ accruedBaseMinor: 0, receivedBaseMinor: 0 });
    expect(await commissionTotals(a, candidateId)).toEqual({ accruedBaseMinor: 360_000, receivedBaseMinor: 120_000 });
  });

  it('accruals cannot be corrected, received or unreceived from another room', async () => {
    await generateAccruals(a, placementId, '2026-12');
    const [accrued, toReceive] = await listAccruals(a);
    await markReceived(a, toReceive.id, '2026-12-05');
    const before = await listAccruals(a);
    const notFound = { key: 'commission.errors.notFound' };
    await expect(updateAccrual(b, accrued.id, { baseMinor: 1 })).rejects.toMatchObject(notFound);
    await expect(markReceived(b, accrued.id, '2026-12-05')).rejects.toMatchObject(notFound);
    await expect(unmarkReceived(b, toReceive.id)).rejects.toMatchObject(notFound);
    expect(await listAccruals(a)).toEqual(before);
  });
});
