import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { changeStage, createCandidate, getCandidate, setStatus } from '@/features/candidates/service';
import { archiveEmployer, createEmployer, unarchiveEmployer } from '@/features/employers/service';
import { createUser } from '@/features/settings/service';
import { createVacancy, getVacancy } from '@/features/vacancies/service';
import { addMonths, monthOf, today } from '@/lib/dates';
import { createTestDb } from '@/test/db';
import { commissionAccruals, vacancies } from '@/db/schema';
import { and, eq } from 'drizzle-orm';
import { generateAccruals, listAccruals, markReceived } from '@/features/commission/service';
import { createPlacementSchema } from './schema';
import {
  cancelPlacement,
  revertStart,
  createPlacement,
  endPlacement,
  getActivePlacement,
  listPlacements,
  reopenPlacement,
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

/** A placement the person has started: only a working placement can be ended. */
async function start(candidateId: number, extra = {}) {
  const placement = await link(candidateId, extra);
  if (placement.status !== 'agreed') return placement;
  await changeStage(db, { candidateId, toStage: 'working' }, userId);
  return { ...placement, status: 'working' as const };
}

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
    const first = await start(ravi, { startDate: '2026-11-10' });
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
    const p = await start(ravi, { startDate: '2026-11-10' });
    await endPlacement(db, p.id, '2026-12-01');
    await expect(
      updatePlacement(db, p.id, { salaryMinor: 1, currency: 'MDL', commissionBps: 1, agreedAt: '2026-11-01' }),
    ).rejects.toMatchObject({ key: 'placements.errors.notActive' });
  });
});

describe('endPlacement', () => {
  it('ends a started placement', async () => {
    const p = await start(ravi, { startDate: '2026-11-10' });
    expect(await endPlacement(db, p.id, '2026-11-10')).toMatchObject({ status: 'ended', endDate: '2026-11-10' });
  });

  it('refuses a placement that never started and an end before the start', async () => {
    const p = await link(ravi);
    await expect(endPlacement(db, p.id, '2026-12-01')).rejects.toMatchObject({ key: 'placements.errors.notStarted' });
    await updatePlacement(db, p.id, { salaryMinor: 1, currency: 'MDL', commissionBps: 1, agreedAt: '2026-11-01', startDate: '2026-11-10' });
    await changeStage(db, { candidateId: ravi, toStage: 'working' }, userId);
    await expect(endPlacement(db, p.id, '2026-11-09')).rejects.toMatchObject({
      key: 'placements.errors.endBeforeStart',
      field: 'endDate',
    });
  });
});

describe('salary bound', () => {
  it('refuses a salary above 10 000 000,00 on create and update', async () => {
    await expect(link(ravi, { salaryMinor: 1_000_000_001, currency: 'MDL', commissionBps: 1000 })).rejects.toMatchObject({
      key: 'common.errors.amountTooLarge',
      field: 'salary',
    });
    const p = await link(ravi, { salaryMinor: 1_000_000_000, currency: 'MDL', commissionBps: 1000 });
    await expect(updatePlacement(db, p.id, { ...terms, salaryMinor: 1_000_000_001 })).rejects.toMatchObject({
      key: 'common.errors.amountTooLarge',
      field: 'salary',
    });
  });
});

describe('endPlacement only for working placements', () => {
  it('refuses an agreed placement even with a planned start date: it must be cancelled', async () => {
    const p = await link(ravi, { startDate: '2026-11-10' });
    expect(p.status).toBe('agreed');
    await expect(endPlacement(db, p.id, '2026-12-01')).rejects.toMatchObject({ key: 'placements.errors.notStarted' });
    expect((await getActivePlacement(db, ravi))?.status).toBe('agreed');
    expect(await generateAccruals(db, p.id, '2026-12')).toBe(0);
    expect((await cancelPlacement(db, p.id)).status).toBe('cancelled');
  });
});

describe('endPlacement date bounds', () => {
  it('refuses an end date before 2000 or more than two years ahead', async () => {
    const p = await start(ravi, { startDate: '1999-06-01' });
    await expect(endPlacement(db, p.id, '1999-12-31')).rejects.toMatchObject({
      key: 'placements.errors.endDateOutOfRange',
      field: 'endDate',
    });
    const q = await start(anna, { startDate: '2026-11-10' });
    // Always beyond the bound, even on 31 December.
    const tooLate = `${Number(today().slice(0, 4)) + 3}-01-01`;
    await expect(endPlacement(db, q.id, tooLate)).rejects.toMatchObject({
      key: 'placements.errors.endDateOutOfRange',
      field: 'endDate',
    });
    const latest = `${Number(today().slice(0, 4)) + 2}${today().slice(4)}`;
    expect((await endPlacement(db, q.id, latest)).endDate).toBe(latest);
  });
});

describe('reopenPlacement', () => {
  it('undoes a mistaken end: working again, no end date, deleted accruals are not recreated', async () => {
    const p = await link(ravi, { startDate: '2026-11-10' });
    await changeStage(db, { candidateId: ravi, toStage: 'working' }, userId);
    await generateAccruals(db, p.id, '2027-02');
    await endPlacement(db, p.id, '2026-11-20');
    expect(await periods(p.id)).toEqual(['2026-11']);
    const other = await link(anna, { startDate: '2026-11-10' });

    expect(await reopenPlacement(db, p.id)).toMatchObject({ status: 'working', endDate: null, startDate: '2026-11-10' });
    expect(await periods(p.id)).toEqual(['2026-11']);
    expect(await getActivePlacement(db, ravi)).toMatchObject({ id: p.id, status: 'working' });
    expect((await listPlacements(db, { candidateId: anna })).map((x) => [x.id, x.status])).toEqual([[other.id, 'agreed']]);
    await generateAccruals(db, p.id, '2027-01');
    expect(await periods(p.id)).toEqual(['2026-11', '2026-12', '2027-01']);
  });

  it('refuses a placement that is not ended and one whose candidate already has another current placement', async () => {
    const p = await start(ravi, { startDate: '2026-11-10' });
    await expect(reopenPlacement(db, p.id)).rejects.toMatchObject({ key: 'placements.errors.notEnded' });
    await endPlacement(db, p.id, '2026-11-20');
    await link(ravi);
    await expect(reopenPlacement(db, p.id)).rejects.toMatchObject({ key: 'placements.errors.alreadyActive' });
    expect((await listPlacements(db, { candidateId: ravi })).find((x) => x.id === p.id)?.status).toBe('ended');
    await expect(reopenPlacement(db, 999)).rejects.toMatchObject({ key: 'placements.errors.notFound' });
  });

  it('refuses when the candidate is no longer active', async () => {
    const p = await start(ravi, { startDate: '2026-11-10' });
    await endPlacement(db, p.id, '2026-11-20');
    await setStatus(db, ravi, 'withdrawn');
    await expect(reopenPlacement(db, p.id)).rejects.toMatchObject({ key: 'placements.errors.candidateNotActive' });
  });
});

describe('cancelPlacement', () => {
  it('cancels only an agreed placement', async () => {
    const p = await start(ravi, { startDate: '2026-11-10' });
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

const terms = { salaryMinor: 1_200_000, currency: 'MDL' as const, commissionBps: 1000, agreedAt: '2026-11-01' };
const periods = async (placementId: number) => (await listAccruals(db, { placementId })).map((r) => r.period);

describe('updatePlacement and accruals', () => {
  it('requires a start date while working', async () => {
    const p = await link(ravi, { startDate: '2026-11-10' });
    await changeStage(db, { candidateId: ravi, toStage: 'working' }, userId);
    await expect(updatePlacement(db, p.id, { ...terms, startDate: null })).rejects.toMatchObject({
      key: 'placements.errors.startRequired',
      field: 'startDate',
    });
  });

  it('removes unreceived accruals outside the new start or term, keeps the rest untouched', async () => {
    const p = await link(ravi, { startDate: '2026-11-10' });
    await changeStage(db, { candidateId: ravi, toStage: 'working' }, userId);
    await generateAccruals(db, p.id, '2027-03');
    await updatePlacement(db, p.id, { ...terms, salaryMinor: 999, startDate: '2026-12-05', commissionMonths: 2 });
    expect(await periods(p.id)).toEqual(['2026-12', '2027-01']);
    expect((await listAccruals(db, { placementId: p.id }))[0].baseMinor).toBe(1_200_000);
  });

  it('removes every unreceived accrual when the start date is cleared', async () => {
    const p = await link(ravi, { startDate: '2026-11-10' });
    await generateAccruals(db, p.id, '2026-12');
    await updatePlacement(db, p.id, { ...terms, startDate: null });
    expect(await periods(p.id)).toEqual([]);
  });

  it('refuses when a received accrual would fall outside the new range', async () => {
    const p = await link(ravi, { startDate: '2026-11-10' });
    await changeStage(db, { candidateId: ravi, toStage: 'working' }, userId);
    await generateAccruals(db, p.id, '2026-12');
    const [first] = await listAccruals(db, { placementId: p.id });
    await markReceived(db, first.id, '2026-12-10');
    await expect(updatePlacement(db, p.id, { ...terms, startDate: '2026-12-01' })).rejects.toMatchObject({
      key: 'placements.errors.receivedOutOfRange',
    });
    expect(await periods(p.id)).toEqual(['2026-11', '2026-12']);
    expect((await getActivePlacement(db, ravi))?.startDate).toBe('2026-11-10');
  });
});

describe('a placement on a candidate already at work', () => {
  it('becomes working when created or updated with a start date after a previous placement ended', async () => {
    const first = await link(ravi, { startDate: '2026-11-10' });
    await changeStage(db, { candidateId: ravi, toStage: 'working' }, userId);
    await endPlacement(db, first.id, '2026-11-30');

    const withStart = await link(ravi, { startDate: '2026-12-01' });
    expect(withStart.status).toBe('working');
    await endPlacement(db, withStart.id, '2026-12-31');

    const noStart = await link(ravi);
    expect(noStart.status).toBe('agreed');
    expect((await updatePlacement(db, noStart.id, { ...terms, startDate: '2027-01-10' })).status).toBe('working');
  });

  it('stays agreed with a start date while the candidate is on an earlier stage', async () => {
    expect((await link(ravi, { startDate: '2026-11-10' })).status).toBe('agreed');
  });
});

describe('revertStart', () => {
  it('undoes a move to working: agreed again, no start date, unreceived accruals removed, stage kept', async () => {
    const p = await link(ravi);
    await changeStage(db, { candidateId: ravi, toStage: 'working' }, userId);
    expect(await generateAccruals(db, p.id, addMonths(monthOf(today()), 1))).toBe(2);
    expect(await revertStart(db, p.id)).toMatchObject({ status: 'agreed', startDate: null });
    expect(await periods(p.id)).toEqual([]);
    expect((await db.select().from(commissionAccruals)).length).toBe(0);
    expect((await getCandidate(db, ravi))?.stage).toBe('working');
  });

  it('refuses with received accruals and for a placement that is not working', async () => {
    const p = await link(ravi, { startDate: '2026-11-10' });
    await expect(revertStart(db, p.id)).rejects.toMatchObject({ key: 'placements.errors.notWorking' });
    await changeStage(db, { candidateId: ravi, toStage: 'working' }, userId);
    await generateAccruals(db, p.id, '2026-11');
    const [row] = await listAccruals(db, { placementId: p.id });
    await markReceived(db, row.id, '2026-12-01');
    await expect(revertStart(db, p.id)).rejects.toMatchObject({ key: 'placements.errors.hasReceived' });
    expect(await periods(p.id)).toEqual(['2026-11']);
  });
});

describe('cancelPlacement with accruals', () => {
  it('refuses an agreed placement that already has accruals; clearing the start date then lets it cancel', async () => {
    // Agreed placements no longer accrue; such rows exist only in data created before that rule.
    const p = await link(ravi, { startDate: '2026-11-10' });
    await db.insert(commissionAccruals).values({
      roomId: db.roomId,
      placementId: p.id,
      period: '2026-11',
      baseMinor: 1_200_000,
      commissionBps: 1000,
      amountMinor: 120_000,
      currency: 'MDL',
      baseAmountMinor: 120_000,
    });
    await expect(cancelPlacement(db, p.id)).rejects.toMatchObject({ key: 'placements.errors.hasAccruals' });
    await updatePlacement(db, p.id, { ...terms, startDate: null });
    expect((await cancelPlacement(db, p.id)).status).toBe('cancelled');
  });
});

describe('createPlacementSchema start date bounds', () => {
  const form = (startDate: string) => ({
    candidateId: '1',
    vacancyId: '1',
    salary: '',
    currency: 'MDL',
    commission: '',
    commissionMonths: '',
    agreedAt: '2026-11-01',
    startDate,
  });

  it('accepts a sensible date or none, refuses before 2000 and more than two years ahead', () => {
    expect(createPlacementSchema.safeParse(form('2026-11-10')).success).toBe(true);
    expect(createPlacementSchema.safeParse(form('')).success).toBe(true);
    for (const bad of ['1999-12-31', '2206-11-10']) {
      const result = createPlacementSchema.safeParse(form(bad));
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]).toMatchObject({ path: ['startDate'], message: 'placements.errors.startDateOutOfRange' });
    }
  });
});

describe('placements under an archived employer', () => {
  const employerOf = async (id: number) => (await getVacancy(db, id))!.employerId;

  it('reopenPlacement refuses while the employer is archived, and works again after unarchiving', async () => {
    const p = await start(ravi, { startDate: '2026-11-10' });
    await endPlacement(db, p.id, '2026-11-20');
    const employerId = await employerOf(vacancyId);
    await archiveEmployer(db, employerId);
    await expect(reopenPlacement(db, p.id)).rejects.toMatchObject({ key: 'placements.errors.employerArchived' });
    expect((await listPlacements(db, { candidateId: ravi }))[0].status).toBe('ended');
    await unarchiveEmployer(db, employerId);
    expect((await reopenPlacement(db, p.id)).status).toBe('working');
  });

  it('createPlacement refuses a vacancy of an archived employer even if it was left open', async () => {
    const employerId = await employerOf(vacancyId);
    await archiveEmployer(db, employerId);
    // Not reachable through the services (archiving closes it, reopening is refused); forced to prove the guard.
    await db.update(vacancies).set({ status: 'in_progress' }).where(and(eq(vacancies.id, vacancyId), eq(vacancies.roomId, db.roomId)));
    await expect(link(ravi)).rejects.toMatchObject({ key: 'placements.errors.employerArchived' });
  });

  it('nothing else can make a placement under an archived employer agreed or working again', async () => {
    const p = await start(ravi, { startDate: '2026-11-10' });
    await endPlacement(db, p.id, '2026-11-20');
    await changeStage(db, { candidateId: ravi, toStage: 'search' }, userId);
    await archiveEmployer(db, await employerOf(vacancyId));
    // the ended placement cannot be edited or reverted, and the stage alone does not start work
    await expect(updatePlacement(db, p.id, { agreedAt: '2026-11-01', startDate: '2026-11-10' })).rejects.toMatchObject({
      key: 'placements.errors.notActive',
    });
    await expect(revertStart(db, p.id)).rejects.toMatchObject({ key: 'placements.errors.notWorking' });
    await expect(changeStage(db, { candidateId: ravi, toStage: 'working' }, userId)).rejects.toMatchObject({
      key: 'placements.errors.noActivePlacement',
    });
    await expect(changeStage(db, { candidateId: ravi, toStage: 'commission' }, userId)).rejects.toMatchObject({
      key: 'placements.errors.noActivePlacement',
    });
    expect((await listPlacements(db, { candidateId: ravi })).map((x) => x.status)).toEqual(['ended']);
  });
});
