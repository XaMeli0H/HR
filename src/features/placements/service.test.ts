import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { createCandidate, setStatus } from '@/features/candidates/service';
import { createEmployer } from '@/features/employers/service';
import { createUser } from '@/features/settings/service';
import { createVacancy } from '@/features/vacancies/service';
import { createTestDb } from '@/test/db';
import {
  cancelPlacement,
  createPlacement,
  endPlacement,
  getActivePlacement,
  listPlacements,
  updatePlacement,
} from './service';

let db: Db;
let userId: number;
let ravi: number;
let anna: number;
let vacancyId: number;
let bareVacancyId: number;

beforeEach(async () => {
  db = await createTestDb();
  userId = (await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' })).id;
  ravi = (await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, userId)).id;
  anna = (await createCandidate(db, { firstName: 'Anna', lastName: 'Petrova', country: 'UA' }, userId)).id;
  const employerId = (await createEmployer(db, { name: 'Kaufland' })).id;
  vacancyId = (
    await createVacancy(db, {
      employerId,
      title: 'Picker',
      salaryMinor: 1_200_000,
      salaryCurrency: 'MDL',
      defaultCommissionBps: 1000,
    })
  ).id;
  bareVacancyId = (await createVacancy(db, { employerId, title: 'Driver' })).id;
});

const link = (candidateId: number, extra = {}) =>
  createPlacement(db, { candidateId, vacancyId, agreedAt: '2026-11-01', ...extra });

describe('createPlacement', () => {
  it('takes salary, currency and percent from the vacancy when omitted', async () => {
    const p = await link(ravi);
    expect(p).toMatchObject({
      salaryMinor: 1_200_000,
      currency: 'MDL',
      commissionBps: 1000,
      commissionMonths: null,
      status: 'agreed',
      startDate: null,
    });
  });

  it('keeps explicit terms', async () => {
    const p = await link(ravi, { salaryMinor: 900_00, currency: 'EUR', commissionBps: 1250, commissionMonths: 6 });
    expect(p).toMatchObject({ salaryMinor: 900_00, currency: 'EUR', commissionBps: 1250, commissionMonths: 6 });
  });

  it('refuses when neither the input nor the vacancy has a salary or a percent', async () => {
    await expect(
      createPlacement(db, { candidateId: ravi, vacancyId: bareVacancyId, agreedAt: '2026-11-01', commissionBps: 1000 }),
    ).rejects.toMatchObject({ key: 'placements.errors.salaryRequired', field: 'salary' });
    await expect(
      createPlacement(db, { candidateId: ravi, vacancyId: bareVacancyId, agreedAt: '2026-11-01', salaryMinor: 100 }),
    ).rejects.toMatchObject({ key: 'placements.errors.commissionRequired', field: 'commission' });
  });

  it('validates salary, percent and term', async () => {
    await expect(link(ravi, { salaryMinor: 0 })).rejects.toMatchObject({ field: 'salary' });
    await expect(link(ravi, { commissionBps: 0 })).rejects.toMatchObject({ field: 'commission' });
    await expect(link(ravi, { commissionBps: 10_001 })).rejects.toMatchObject({ field: 'commission' });
    await expect(link(ravi, { commissionMonths: 0 })).rejects.toMatchObject({ field: 'commissionMonths' });
    await expect(link(ravi, { commissionMonths: 1.5 })).rejects.toMatchObject({ field: 'commissionMonths' });
    expect((await link(ravi, { commissionBps: 10_000, commissionMonths: 1 })).commissionBps).toBe(10_000);
  });

  it('allows only one agreed or working placement per candidate', async () => {
    await link(ravi);
    await expect(link(ravi)).rejects.toMatchObject({ key: 'placements.errors.alreadyActive' });
    expect((await link(anna)).candidateId).toBe(anna);
  });

  it('allows a new placement after the previous one ended or was cancelled', async () => {
    const first = await link(ravi, { startDate: '2026-11-10' });
    await endPlacement(db, first.id, '2026-12-31');
    const second = await link(ravi);
    await cancelPlacement(db, second.id);
    expect((await link(ravi)).status).toBe('agreed');
  });

  it('refuses a closed or unknown vacancy, an unknown or inactive candidate', async () => {
    const employerId = (await createEmployer(db, { name: 'Metro' })).id;
    const closed = await createVacancy(db, { employerId, title: 'Old', salaryMinor: 1, defaultCommissionBps: 1, status: 'closed' });
    await expect(link(ravi, { vacancyId: closed.id })).rejects.toMatchObject({ key: 'placements.errors.vacancyClosed' });
    await expect(link(ravi, { vacancyId: 999 })).rejects.toMatchObject({ key: 'placements.errors.vacancyNotFound' });
    await expect(link(999)).rejects.toMatchObject({ key: 'candidates.errors.notFound' });
    await setStatus(db, ravi, 'rejected');
    await expect(link(ravi)).rejects.toMatchObject({ key: 'placements.errors.candidateNotActive' });
  });
});

describe('getActivePlacement', () => {
  it('returns the agreed or working placement with names, or null', async () => {
    expect(await getActivePlacement(db, ravi)).toBeNull();
    const p = await link(ravi);
    await link(anna);
    expect(await getActivePlacement(db, ravi)).toMatchObject({
      id: p.id,
      candidateId: ravi,
      vacancyTitle: 'Picker',
      employerName: 'Kaufland',
    });
    await cancelPlacement(db, p.id);
    expect(await getActivePlacement(db, ravi)).toBeNull();
  });
});

describe('updatePlacement', () => {
  it('changes the terms of an active placement', async () => {
    const p = await link(ravi);
    const updated = await updatePlacement(db, p.id, {
      salaryMinor: 1_500_000,
      currency: 'MDL',
      commissionBps: 800,
      commissionMonths: 12,
      agreedAt: '2026-11-02',
      startDate: '2026-11-20',
      notes: ' night shift ',
    });
    expect(updated).toMatchObject({
      salaryMinor: 1_500_000,
      commissionBps: 800,
      commissionMonths: 12,
      agreedAt: '2026-11-02',
      startDate: '2026-11-20',
      notes: 'night shift',
      status: 'agreed',
    });
  });

  it('refuses an ended placement', async () => {
    const p = await link(ravi, { startDate: '2026-11-10' });
    await endPlacement(db, p.id, '2026-12-01');
    await expect(
      updatePlacement(db, p.id, { salaryMinor: 1, currency: 'MDL', commissionBps: 1, agreedAt: '2026-11-01' }),
    ).rejects.toMatchObject({ key: 'placements.errors.notActive' });
  });
});

describe('endPlacement', () => {
  it('ends a started placement', async () => {
    const p = await link(ravi, { startDate: '2026-11-10' });
    expect(await endPlacement(db, p.id, '2026-11-10')).toMatchObject({ status: 'ended', endDate: '2026-11-10' });
  });

  it('refuses a placement that never started and an end before the start', async () => {
    const p = await link(ravi);
    await expect(endPlacement(db, p.id, '2026-12-01')).rejects.toMatchObject({ key: 'placements.errors.notStarted' });
    await updatePlacement(db, p.id, { salaryMinor: 1, currency: 'MDL', commissionBps: 1, agreedAt: '2026-11-01', startDate: '2026-11-10' });
    await expect(endPlacement(db, p.id, '2026-11-09')).rejects.toMatchObject({
      key: 'placements.errors.endBeforeStart',
      field: 'endDate',
    });
  });
});

describe('cancelPlacement', () => {
  it('cancels only an agreed placement', async () => {
    const p = await link(ravi, { startDate: '2026-11-10' });
    await endPlacement(db, p.id, '2026-11-30');
    await expect(cancelPlacement(db, p.id)).rejects.toMatchObject({ key: 'placements.errors.notAgreed' });
    const q = await link(ravi);
    expect((await cancelPlacement(db, q.id)).status).toBe('cancelled');
  });
});

describe('listPlacements', () => {
  it('filters by candidate and vacancy, newest first', async () => {
    const a = await link(ravi);
    const b = await link(anna);
    expect((await listPlacements(db, { candidateId: ravi })).map((p) => p.id)).toEqual([a.id]);
    expect((await listPlacements(db, { vacancyId })).map((p) => [p.id, p.candidateName])).toEqual([
      [b.id, 'Anna Petrova'],
      [a.id, 'Ravi Kumar'],
    ]);
    expect(await listPlacements(db, { vacancyId: bareVacancyId })).toEqual([]);
  });
});
