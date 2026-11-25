import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { createCandidate, changeStage, setStatus } from '@/features/candidates/service';
import { generateAccruals, markReceived, listAccruals } from '@/features/commission/service';
import { addExpense } from '@/features/expenses/service';
import { createEmployer } from '@/features/employers/service';
import { createPlacement } from '@/features/placements/service';
import { createVacancy } from '@/features/vacancies/service';
import { createUser, setRate } from '@/features/settings/service';
import { createTestDb } from '@/test/db';
import { commissionForPeriod, expensesForMonth, stageCounts } from './service';

let db: Db;
let userId: number;

beforeEach(async () => {
  db = await createTestDb();
  userId = (await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' })).id;
  await setRate(db, 'EUR', 20_000_000);
});

const person = (firstName: string) => createCandidate(db, { firstName, lastName: 'X', country: 'IN' }, userId);

describe('stageCounts', () => {
  it('counts active candidates per stage, zero for empty stages, ignoring other statuses', async () => {
    const a = await person('A');
    await person('B');
    const c = await person('C');
    const d = await person('D');
    await changeStage(db, { candidateId: a.id, toStage: 'selection' }, userId);
    await changeStage(db, { candidateId: d.id, toStage: 'selection' }, userId);
    await setStatus(db, c.id, 'rejected');
    await setStatus(db, d.id, 'withdrawn');
    const counts = await stageCounts(db);
    expect(counts.search).toBe(1);
    expect(counts.selection).toBe(1);
    expect(counts.housing).toBe(0);
    expect(Object.values(counts).reduce((x, y) => x + y, 0)).toBe(2);
  });
});

describe('expensesForMonth', () => {
  it('sums base amounts of the month only, across candidates', async () => {
    const a = await person('A');
    const b = await person('B');
    const e = (candidateId: number, date: string, amountMinor: number, currency: 'MDL' | 'EUR' = 'MDL') =>
      addExpense(db, { candidateId, category: 'other', date, amountMinor, currency }, userId);
    await e(a.id, '2026-06-01', 1000);
    await e(b.id, '2026-06-30', 500);
    await e(a.id, '2026-06-15', 100, 'EUR');
    await e(a.id, '2026-05-31', 9999);
    await e(b.id, '2026-07-01', 9999);
    expect(await expensesForMonth(db, '2026-06')).toBe(1000 + 500 + 2000);
    expect(await expensesForMonth(db, '2026-08')).toBe(0);
  });
});

describe('commissionForPeriod', () => {
  it('sums accrued and received base amounts of one period', async () => {
    const employer = await createEmployer(db, { name: 'Acme' });
    const vacancy = await createVacancy(db, { employerId: employer.id, title: 'Welder', headcount: 2, defaultCommissionBps: 1000 });
    const mk = async (name: string, salaryMinor: number) => {
      const c = await person(name);
      const p = await createPlacement(db, {
        candidateId: c.id,
        vacancyId: vacancy.id,
        agreedAt: '2026-05-01',
        startDate: '2026-05-01',
        salaryMinor,
        currency: 'MDL',
        commissionBps: 1000,
      });
      await changeStage(db, { candidateId: c.id, toStage: 'working' }, userId);
      await generateAccruals(db, p.id, '2026-06');
    };
    await mk('A', 1_000_000);
    await mk('B', 500_000);
    const [june] = await listAccruals(db, { period: '2026-06' });
    await markReceived(db, june.id, '2026-06-20');

    const totals = await commissionForPeriod(db, '2026-06');
    const all = await listAccruals(db, { period: '2026-06' });
    expect(all).toHaveLength(2);
    expect(totals.accruedBaseMinor).toBe(all.reduce((s, a) => s + a.baseAmountMinor, 0));
    expect(totals.receivedBaseMinor).toBe(june.baseAmountMinor);
    expect(totals.accruedBaseMinor).toBeGreaterThan(totals.receivedBaseMinor);
    expect(await commissionForPeriod(db, '2026-04')).toEqual({ accruedBaseMinor: 0, receivedBaseMinor: 0 });
  });
});
