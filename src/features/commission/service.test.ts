import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { changeStage, createCandidate } from '@/features/candidates/service';
import { createEmployer } from '@/features/employers/service';
import { cancelPlacement, createPlacement, endPlacement, updatePlacement, type PlacementInput } from '@/features/placements/service';
import { createUser, setRate } from '@/features/settings/service';
import { createVacancy } from '@/features/vacancies/service';
import { createTestDb } from '@/test/db';
import {
  commissionTotals,
  generateAccruals,
  generateAllAccruals,
  listAccruals,
  markReceived,
  unmarkReceived,
  updateAccrual,
} from './service';

let db: Db;
let userId: number;
let ravi: number;
let anna: number;
let vacancyId: number;

beforeEach(async () => {
  db = await createTestDb();
  userId = (await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' })).id;
  ravi = (await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, userId)).id;
  anna = (await createCandidate(db, { firstName: 'Anna', lastName: 'Petrova', country: 'UA' }, userId)).id;
  const employerId = (await createEmployer(db, { name: 'Kaufland' })).id;
  vacancyId = (
    await createVacancy(db, { employerId, title: 'Picker', salaryMinor: 1_200_000, defaultCommissionBps: 1000 })
  ).id;
  await setRate(db, 'EUR', 19_500_000);
});

/**
 * 12 000,00 MDL at 10 %, started 2026-11-24. Only a working (or ended) placement
 * accrues, so by default the candidate goes to work; `start: false` keeps it agreed.
 */
async function place(candidateId: number, extra: Partial<PlacementInput> = {}, { start = true } = {}) {
  const placement = await createPlacement(db, {
    candidateId,
    vacancyId,
    agreedAt: '2026-11-01',
    startDate: '2026-11-24',
    ...extra,
  });
  if (!start || !placement.startDate || placement.status !== 'agreed') return placement;
  await changeStage(db, { candidateId, toStage: 'working' }, userId);
  return { ...placement, status: 'working' as const };
}

const terms = { salaryMinor: 1_200_000, currency: 'MDL' as const, commissionBps: 1000, agreedAt: '2026-11-01', startDate: '2026-11-24' };

describe('generateAccruals', () => {
  it('accrues 1 200,00 a month on a salary of 12 000,00 at 10 %', async () => {
    const p = await place(ravi);
    expect(await generateAccruals(db, p.id, '2027-01')).toBe(3);
    const rows = await listAccruals(db, { placementId: p.id });
    expect(rows.map((r) => r.period)).toEqual(['2026-11', '2026-12', '2027-01']);
    expect(rows[0]).toMatchObject({
      baseMinor: 1_200_000,
      commissionBps: 1000,
      amountMinor: 120_000,
      currency: 'MDL',
      baseAmountMinor: 120_000,
      status: 'accrued',
      receivedAt: null,
      candidateId: ravi,
      candidateName: 'Ravi Kumar',
      vacancyTitle: 'Picker',
      employerName: 'Kaufland',
    });
  });

  it('returns 0 the second time and changes nothing', async () => {
    const p = await place(ravi);
    await generateAccruals(db, p.id, '2027-01');
    const before = await listAccruals(db, { placementId: p.id });
    expect(await generateAccruals(db, p.id, '2027-01')).toBe(0);
    expect(await listAccruals(db, { placementId: p.id })).toEqual(before);
  });

  it('adds only the missing months and survives concurrent runs', async () => {
    const p = await place(ravi);
    await generateAccruals(db, p.id, '2026-12');
    const counts = await Promise.all([generateAccruals(db, p.id, '2027-02'), generateAccruals(db, p.id, '2027-02')]);
    expect(counts[0] + counts[1]).toBe(2);
    expect((await listAccruals(db, { placementId: p.id })).map((r) => r.period)).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
  });

  it('does not touch existing accruals when the percent changes', async () => {
    const p = await place(ravi);
    await generateAccruals(db, p.id, '2026-12');
    await updatePlacement(db, p.id, { ...terms, commissionBps: 1500 });
    await generateAccruals(db, p.id, '2027-01');
    const rows = await listAccruals(db, { placementId: p.id });
    expect(rows.map((r) => [r.period, r.commissionBps, r.amountMinor])).toEqual([
      ['2026-11', 1000, 120_000],
      ['2026-12', 1000, 120_000],
      ['2027-01', 1500, 180_000],
    ]);
  });

  it('converts to the base currency and refuses an unset rate', async () => {
    const eur = await place(ravi, { salaryMinor: 100_000, currency: 'EUR' });
    await generateAccruals(db, eur.id, '2026-11');
    expect((await listAccruals(db, { placementId: eur.id }))[0]).toMatchObject({
      amountMinor: 10_000,
      currency: 'EUR',
      baseAmountMinor: 195_000,
    });
    const usd = await place(anna, { salaryMinor: 100_000, currency: 'USD' });
    await expect(generateAccruals(db, usd.id, '2026-11')).rejects.toMatchObject({ key: 'settings.errors.rateNotSet' });
    expect(await listAccruals(db, { placementId: usd.id })).toEqual([]);
  });

  it('respects the term and creates nothing without a start date', async () => {
    const p = await place(ravi, { commissionMonths: 2 });
    expect(await generateAccruals(db, p.id, '2027-06')).toBe(2);
    const notStarted = await place(anna, { startDate: null });
    expect(await generateAccruals(db, notStarted.id, '2027-06')).toBe(0);
  });

  it('creates nothing for a cancelled placement even with a start date', async () => {
    const p = await place(ravi, {}, { start: false });
    await cancelPlacement(db, p.id);
    expect(await generateAccruals(db, p.id, '2027-06')).toBe(0);
    expect(await generateAllAccruals(db, '2027-06')).toBe(0);
  });

  it('refuses an unknown placement', async () => {
    await expect(generateAccruals(db, 999, '2026-11')).rejects.toMatchObject({ key: 'placements.errors.notFound' });
  });
});

describe('only working or ended placements accrue', () => {
  it('an agreed placement never accrues, whatever its planned start date', async () => {
    const agreed = await place(ravi, { startDate: '2026-01-10' }, { start: false });
    expect(agreed.status).toBe('agreed');
    expect(await generateAccruals(db, agreed.id, '2026-12')).toBe(0);
    const working = await place(anna, { startDate: '2026-10-05', salaryMinor: 900_000 });
    expect(await generateAllAccruals(db, '2026-12')).toBe(3);
    expect((await listAccruals(db)).map((r) => [r.candidateName, r.period, r.amountMinor])).toEqual([
      ['Anna Petrova', '2026-10', 90_000],
      ['Anna Petrova', '2026-11', 90_000],
      ['Anna Petrova', '2026-12', 90_000],
    ]);
    await endPlacement(db, working.id, '2026-11-15');
    await generateAllAccruals(db, '2027-03');
    expect(await commissionTotals(db, anna)).toEqual({ accruedBaseMinor: 180_000, receivedBaseMinor: 0 });
    expect(await commissionTotals(db, ravi)).toEqual({ accruedBaseMinor: 0, receivedBaseMinor: 0 });
  });
});

describe('generateAllAccruals', () => {
  it('accrues every started, not cancelled placement', async () => {
    await place(ravi);
    await place(anna, { startDate: null });
    expect(await generateAllAccruals(db, '2026-12')).toBe(2);
    expect(await generateAllAccruals(db, '2026-12')).toBe(0);
  });
});

describe('updateAccrual', () => {
  it('recomputes the amount with the stored percent', async () => {
    const p = await place(ravi);
    await generateAccruals(db, p.id, '2026-11');
    const [row] = await listAccruals(db, { placementId: p.id });
    await updatePlacement(db, p.id, { ...terms, commissionBps: 2000 });
    expect(await updateAccrual(db, row.id, { baseMinor: 300_000 })).toMatchObject({
      baseMinor: 300_000,
      commissionBps: 1000,
      amountMinor: 30_000,
      baseAmountMinor: 30_000,
    });
  });

  it('accepts a zero base: no commission this month, and generation still skips the month', async () => {
    const p = await place(ravi, { salaryMinor: 100_000, currency: 'EUR' });
    await generateAccruals(db, p.id, '2026-11');
    const [row] = await listAccruals(db, { placementId: p.id });
    expect(await updateAccrual(db, row.id, { baseMinor: 0 })).toMatchObject({ baseMinor: 0, amountMinor: 0, baseAmountMinor: 0 });
    expect(await generateAccruals(db, p.id, '2026-11')).toBe(0);
    expect(await commissionTotals(db, ravi)).toEqual({ accruedBaseMinor: 0, receivedBaseMinor: 0 });
  });

  it('refuses a received accrual and a negative base', async () => {
    const p = await place(ravi);
    await generateAccruals(db, p.id, '2026-11');
    const [row] = await listAccruals(db, { placementId: p.id });
    await expect(updateAccrual(db, row.id, { baseMinor: -1 })).rejects.toMatchObject({ field: 'base' });
    await markReceived(db, row.id, '2026-12-05');
    await expect(updateAccrual(db, row.id, { baseMinor: 1 })).rejects.toMatchObject({
      key: 'commission.errors.alreadyReceived',
    });
  });
});

describe('accrual base bound', () => {
  it('refuses a base above 10 000 000,00', async () => {
    const p = await place(ravi);
    await generateAccruals(db, p.id, '2026-11');
    const [row] = await listAccruals(db, { placementId: p.id });
    await expect(updateAccrual(db, row.id, { baseMinor: 1_000_000_001 })).rejects.toMatchObject({
      key: 'common.errors.amountTooLarge',
      field: 'base',
    });
    expect((await updateAccrual(db, row.id, { baseMinor: 1_000_000_000 })).amountMinor).toBe(100_000_000);
  });
});

describe('markReceived and commissionTotals', () => {
  it('moves an accrual into received and back, per candidate', async () => {
    const pr = await place(ravi);
    await place(anna, { salaryMinor: 100_000, currency: 'EUR', commissionBps: 1000 });
    await generateAllAccruals(db, '2026-12');
    expect(await commissionTotals(db, ravi)).toEqual({ accruedBaseMinor: 240_000, receivedBaseMinor: 0 });
    expect(await commissionTotals(db, anna)).toEqual({ accruedBaseMinor: 390_000, receivedBaseMinor: 0 });

    const [first] = await listAccruals(db, { placementId: pr.id });
    expect(await markReceived(db, first.id, '2026-12-10')).toMatchObject({ status: 'received', receivedAt: '2026-12-10' });
    expect(await commissionTotals(db, ravi)).toEqual({ accruedBaseMinor: 240_000, receivedBaseMinor: 120_000 });
    expect(await commissionTotals(db, anna)).toEqual({ accruedBaseMinor: 390_000, receivedBaseMinor: 0 });

    expect(await unmarkReceived(db, first.id)).toMatchObject({ status: 'accrued', receivedAt: null });
    expect(await commissionTotals(db, ravi)).toEqual({ accruedBaseMinor: 240_000, receivedBaseMinor: 0 });
  });

  it('sums over all placements of the candidate', async () => {
    const first = await place(ravi, { commissionMonths: 1 });
    await generateAccruals(db, first.id, '2026-11');
    await endPlacement(db, first.id, '2026-11-30');
    const second = await place(ravi, { startDate: '2026-12-01' });
    await generateAccruals(db, second.id, '2026-12');
    expect(await commissionTotals(db, ravi)).toEqual({ accruedBaseMinor: 240_000, receivedBaseMinor: 0 });
    expect(await commissionTotals(db, anna)).toEqual({ accruedBaseMinor: 0, receivedBaseMinor: 0 });
  });
});

describe('listAccruals', () => {
  it('filters by period and status across candidates', async () => {
    await place(ravi);
    await place(anna);
    await generateAllAccruals(db, '2026-12');
    const december = await listAccruals(db, { period: '2026-12' });
    expect(december.map((r) => r.candidateName)).toEqual(['Anna Petrova', 'Ravi Kumar']);
    await markReceived(db, december[0].id, '2027-01-05');
    expect((await listAccruals(db, { period: '2026-12', status: 'received' })).map((r) => r.candidateName)).toEqual([
      'Anna Petrova',
    ]);
    expect(await listAccruals(db, { period: '2026-10' })).toEqual([]);
  });
});

describe('endPlacement and accruals', () => {
  it('drops unreceived accruals after the end month and refuses when one was received', async () => {
    const p = await place(ravi);
    await generateAccruals(db, p.id, '2027-02');
    const rows = await listAccruals(db, { placementId: p.id });
    await markReceived(db, rows[3].id, '2027-03-01');
    await expect(endPlacement(db, p.id, '2026-12-15')).rejects.toMatchObject({
      key: 'placements.errors.receivedAfterEnd',
    });
    await unmarkReceived(db, rows[3].id);
    await endPlacement(db, p.id, '2026-12-15');
    expect((await listAccruals(db, { placementId: p.id })).map((r) => r.period)).toEqual(['2026-11', '2026-12']);
  });
});

describe('markReceived and unmarkReceived guards', () => {
  it('refuses to re-mark a received accrual or to unmark an accrued one', async () => {
    const p = await place(ravi);
    await generateAccruals(db, p.id, '2026-11');
    const [row] = await listAccruals(db, { placementId: p.id });
    await expect(unmarkReceived(db, row.id)).rejects.toMatchObject({ key: 'commission.errors.notReceived' });
    await markReceived(db, row.id, '2026-12-10');
    await expect(markReceived(db, row.id, '2026-12-20')).rejects.toMatchObject({
      key: 'commission.errors.alreadyReceived',
    });
    expect((await listAccruals(db, { placementId: p.id }))[0].receivedAt).toBe('2026-12-10');
    await expect(markReceived(db, 999, '2026-12-20')).rejects.toMatchObject({ key: 'commission.errors.notFound' });
  });
});
