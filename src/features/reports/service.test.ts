import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { changeStage, createCandidate, setStatus } from '@/features/candidates/service';
import { generateAllAccruals, listAccruals, markReceived } from '@/features/commission/service';
import { commissionForPeriod, expensesForMonth } from '@/features/dashboard/service';
import { archiveEmployer, createEmployer } from '@/features/employers/service';
import { addExpense } from '@/features/expenses/service';
import { addReimbursement } from '@/features/expenses/reimbursements';
import { createPlacement, endPlacement, listPlacements } from '@/features/placements/service';
import { createUser, setRate } from '@/features/settings/service';
import { createVacancy } from '@/features/vacancies/service';
import { addTestRoom, createBaseTestDb, createTestDb } from '@/test/db';
import type { BaseDb } from '@/db';
import { reportCsv } from './export';
import { REPORT_IDS } from './filter';
import { commissionReport, employersReport, expensesReport, funnelReport, paybackReport } from './service';

/*
 * Shared data. 1 EUR = 20 MDL (base). Amounts are minor units (bani / cents).
 *
 * Candidates: A Ravi, B Sita, C Dev, D Nina (nothing but a profile).
 * Stages: A search>selection>employer_agreement>selection>employer_agreement>working
 *         B search>selection>working; C search>selection>visa_permit, then rejected; D search.
 * (Only working or ended placements accrue, so B goes to work.)
 * Expenses: A 1000 bani flight 03-10, 1.00 EUR visa 03-20 (=2000 bani)       -> 3000
 *           B 500 bani flight 04-05, 300 bani food 02-28                     -> 800
 *           C 0.50 EUR housing 04-10 (=1000 bani)                             -> 1000
 * Reimbursements: A 700 bani + 20.00 EUR (=40000 bani)                          -> 40700
 * Placements: A at Acme, salary 10000.00 MDL, 10 %, start 2026-03-01 => 100000 per month
 *             B at Beta, salary 500.00 EUR, 5 %, start 2026-04-01 => 25.00 EUR = 50000 MDL per month
 *             D at Beta (v4), only agreed, no start: never accrues, not counted as working
 * Accruals up to 2026-05: A 03, 04, 05 (100000 each), B 04, 05 (50000 each).
 * Received: A 03 and B 05.
 */
let base: BaseDb;
let db: Db;
let id: Record<string, number> = {};

beforeEach(async () => {
  base = await createBaseTestDb();
  db = await addTestRoom(base, 'A');
  id = await seed(db, 'boss');
});

/** Writes the shared data into a room (with its own user `login`); returns the ids by key. */
async function seed(db: Db, login: string): Promise<Record<string, number>> {
  const id: Record<string, number> = {};
  const userId = (await createUser(db, { login, name: 'Boss', password: 'password1' })).id;
  id.user = userId;
  await setRate(db, 'EUR', 20_000_000);

  const person = async (key: string, firstName: string, lastName: string) => {
    id[key] = (await createCandidate(db, { firstName, lastName, country: 'IN' }, userId)).id;
  };
  await person('A', 'Ravi', 'Kumar');
  await person('B', 'Sita', 'Rao');
  await person('C', 'Dev', 'Patel');
  await person('D', 'Nina', 'Das');
  const go = (key: string, toStage: Parameters<typeof changeStage>[1]['toStage']) =>
    changeStage(db, { candidateId: id[key], toStage }, userId);

  await go('A', 'selection');
  await go('A', 'employer_agreement');
  await go('A', 'selection');
  await go('A', 'employer_agreement');
  await go('B', 'selection');
  await go('C', 'selection');
  await go('C', 'visa_permit');
  await setStatus(db, id.C, 'rejected');

  const exp = (key: string, category: 'flight' | 'visa' | 'housing' | 'food', date: string, amountMinor: number, currency: 'MDL' | 'EUR' = 'MDL') =>
    addExpense(db, { candidateId: id[key], category, date, amountMinor, currency }, userId);
  await exp('A', 'flight', '2026-03-10', 1000);
  await exp('A', 'visa', '2026-03-20', 100, 'EUR');
  await exp('B', 'flight', '2026-04-05', 500);
  await exp('B', 'food', '2026-02-28', 300);
  await exp('C', 'housing', '2026-04-10', 50, 'EUR');
  await addReimbursement(db, { candidateId: id.A, payer: 'worker', date: '2026-04-01', amountMinor: 700, currency: 'MDL' }, userId);
  await addReimbursement(db, { candidateId: id.A, payer: 'employer', date: '2026-04-02', amountMinor: 2000, currency: 'EUR' }, userId);

  id.acme = (await createEmployer(db, { name: 'Acme' })).id;
  id.beta = (await createEmployer(db, { name: 'Beta' })).id;
  id.gamma = (await createEmployer(db, { name: 'Gamma' })).id;
  const vacancy = async (key: string, employerKey: string, status: 'in_progress' | 'closed', salaryCurrency: 'MDL' | 'EUR' = 'MDL') => {
    id[key] = (await createVacancy(db, { employerId: id[employerKey], title: key, status, salaryCurrency })).id;
  };
  await vacancy('v1', 'acme', 'in_progress');
  await vacancy('v2', 'acme', 'closed');
  await vacancy('v3', 'beta', 'in_progress', 'EUR');
  await vacancy('v4', 'beta', 'in_progress', 'EUR');
  await createPlacement(db, { candidateId: id.A, vacancyId: id.v1, agreedAt: '2026-02-20', salaryMinor: 1_000_000, currency: 'MDL', commissionBps: 1000, startDate: '2026-03-01' });
  await createPlacement(db, { candidateId: id.B, vacancyId: id.v3, agreedAt: '2026-03-20', salaryMinor: 50_000, currency: 'EUR', commissionBps: 500, startDate: '2026-04-01' });
  await createPlacement(db, { candidateId: id.D, vacancyId: id.v4, agreedAt: '2026-04-20', salaryMinor: 40_000, currency: 'EUR', commissionBps: 500 });
  await go('A', 'working');
  await go('B', 'working');

  await generateAllAccruals(db, '2026-05');
  const accrual = async (candidateId: number, period: string) => {
    const [row] = await listAccruals(db, { period }).then((rows) => rows.filter((r) => r.candidateId === candidateId));
    await markReceived(db, row.id, '2026-06-01');
  };
  await accrual(id.A, '2026-03');
  await accrual(id.B, '2026-05');
  return id;
}

describe('funnelReport', () => {
  it('counts active candidates now and distinct candidates ever reached per stage', async () => {
    const report = await funnelReport(db);
    expect(report.stages.map((s) => s.stage)).toEqual([
      'search',
      'selection',
      'employer_agreement',
      'visa_permit',
      'relocation',
      'housing',
      'paperwork',
      'working',
      'commission',
    ]);
    const by = Object.fromEntries(report.stages.map((s) => [s.stage, [s.active, s.reached]]));
    // active: D on search, A and B working; C is rejected. reached: A went to selection twice but counts once.
    expect(by).toEqual({
      search: [1, 4],
      selection: [0, 3],
      employer_agreement: [0, 1],
      visa_permit: [0, 1],
      relocation: [0, 0],
      housing: [0, 0],
      paperwork: [0, 0],
      working: [2, 2],
      commission: [0, 0],
    });
    expect(report.byStatus).toEqual({ active: 3, archived: 0, rejected: 1, withdrawn: 0 });
    expect(report.totals).toEqual({ active: 3 });
  });
});

describe('expensesReport', () => {
  it('totals by category (enum order) and by candidate (largest first) from base snapshots', async () => {
    const report = await expensesReport(db, {});
    // 1000 + 2000 + 500 + 300 + 1000 = 4800
    expect(report.totalBaseMinor).toBe(4800);
    // flight 1000 + 500, visa 2000, housing 1000, food 300; zero categories omitted
    expect(report.byCategory).toEqual([
      { category: 'flight', baseMinor: 1500 },
      { category: 'visa', baseMinor: 2000 },
      { category: 'housing', baseMinor: 1000 },
      { category: 'food', baseMinor: 300 },
    ]);
    expect(report.byCandidate).toEqual([
      { candidateId: id.A, name: 'Ravi Kumar', baseMinor: 3000 },
      { candidateId: id.C, name: 'Dev Patel', baseMinor: 1000 },
      { candidateId: id.B, name: 'Sita Rao', baseMinor: 800 },
    ]);
  });

  it('filters by date with inclusive bounds', async () => {
    const report = await expensesReport(db, { from: '2026-03-10', to: '2026-04-05' });
    // A 1000 + 2000, B 500 (04-05 included); B 02-28 and C 04-10 are outside
    expect(report.totalBaseMinor).toBe(3500);
    expect(report.byCategory).toEqual([
      { category: 'flight', baseMinor: 1500 },
      { category: 'visa', baseMinor: 2000 },
    ]);
    expect(report.byCandidate).toEqual([
      { candidateId: id.A, name: 'Ravi Kumar', baseMinor: 3000 },
      { candidateId: id.B, name: 'Sita Rao', baseMinor: 500 },
    ]);
    const upTo = await expensesReport(db, { to: '2026-03-10' });
    // A 1000 on the bound, B 300
    expect(upTo.totalBaseMinor).toBe(1300);
  });

  it('is empty without expenses in the period', async () => {
    expect(await expensesReport(db, { from: '2030-01-01' })).toEqual({ totalBaseMinor: 0, byCategory: [], byCandidate: [] });
  });
});

describe('commissionReport', () => {
  it('sums accrued (received included) and received per period, ascending', async () => {
    const report = await commissionReport(db, {});
    // 03: A 100000 (received). 04: A 100000 + B 50000. 05: A 100000 + B 50000 (B received)
    expect(report.rows).toEqual([
      { period: '2026-03', accruedBaseMinor: 100_000, receivedBaseMinor: 100_000 },
      { period: '2026-04', accruedBaseMinor: 150_000, receivedBaseMinor: 0 },
      { period: '2026-05', accruedBaseMinor: 150_000, receivedBaseMinor: 50_000 },
    ]);
    expect(report.totals).toEqual({ accruedBaseMinor: 400_000, receivedBaseMinor: 150_000 });
  });

  it('bounds periods by the months of from and to, inclusively', async () => {
    const report = await commissionReport(db, { from: '2026-04-15', to: '2026-04-20' });
    expect(report.rows).toEqual([{ period: '2026-04', accruedBaseMinor: 150_000, receivedBaseMinor: 0 }]);
    expect(report.totals).toEqual({ accruedBaseMinor: 150_000, receivedBaseMinor: 0 });
    const fromOnly = await commissionReport(db, { from: '2026-05-01' });
    expect(fromOnly.rows.map((r) => r.period)).toEqual(['2026-05']);
    expect((await commissionReport(db, { to: '2026-03-31' })).rows.map((r) => r.period)).toEqual(['2026-03']);
  });
});

describe('paybackReport', () => {
  it('has one row per candidate with money movements, worst balance first', async () => {
    const report = await paybackReport(db);
    // A: 100000 received + 40700 reimbursed (700 + 2000 cents x 20) - 3000 expenses = 137700; accrued 300000
    // B: 50000 received - 800 expenses = 49200; accrued 100000
    // C: -1000 (only an expense). D has nothing and is omitted.
    expect(report.rows).toEqual([
      { candidateId: id.C, name: 'Dev Patel', expensesBaseMinor: 1000, reimbursedBaseMinor: 0, accruedBaseMinor: 0, receivedBaseMinor: 0, balanceMinor: -1000 },
      { candidateId: id.B, name: 'Sita Rao', expensesBaseMinor: 800, reimbursedBaseMinor: 0, accruedBaseMinor: 100_000, receivedBaseMinor: 50_000, balanceMinor: 49_200 },
      { candidateId: id.A, name: 'Ravi Kumar', expensesBaseMinor: 3000, reimbursedBaseMinor: 40_700, accruedBaseMinor: 300_000, receivedBaseMinor: 100_000, balanceMinor: 137_700 },
    ]);
    // 4800 expenses, 40700 reimbursed, 400000 accrued, 150000 received; 150000 + 40700 - 4800 = 185900
    expect(report.totals).toEqual({
      expensesBaseMinor: 4800,
      reimbursedBaseMinor: 40_700,
      accruedBaseMinor: 400_000,
      receivedBaseMinor: 150_000,
      balanceMinor: 185_900,
    });
  });

  it('does not change when the rate changes later (snapshots)', async () => {
    await setRate(db, 'EUR', 30_000_000);
    expect((await paybackReport(db)).totals.reimbursedBaseMinor).toBe(40_700);
  });

  it('is empty on an empty database', async () => {
    const empty = await createTestDb();
    expect(await paybackReport(empty)).toEqual({
      rows: [],
      totals: { expensesBaseMinor: 0, reimbursedBaseMinor: 0, accruedBaseMinor: 0, receivedBaseMinor: 0, balanceMinor: 0 },
    });
  });
});

describe('employersReport', () => {
  it('counts open vacancies, working placements and commission per employer, zeros included', async () => {
    const report = await employersReport(db);
    // Acme: v1 open (v2 closed); A working; accrued 300000, received 100000
    // Beta: v3 and v4 open; B working, D only agreed (not counted); accrued 100000, received 50000
    // Gamma: nothing
    expect(report.rows).toEqual([
      { employerId: id.acme, name: 'Acme', openVacancies: 1, workingPlacements: 1, accruedBaseMinor: 300_000, receivedBaseMinor: 100_000 },
      { employerId: id.beta, name: 'Beta', openVacancies: 2, workingPlacements: 1, accruedBaseMinor: 100_000, receivedBaseMinor: 50_000 },
      { employerId: id.gamma, name: 'Gamma', openVacancies: 0, workingPlacements: 0, accruedBaseMinor: 0, receivedBaseMinor: 0 },
    ]);
    // 1 + 2 + 0 open, 1 + 1 + 0 working, 300000 + 100000 accrued, 100000 + 50000 received
    expect(report.totals).toEqual({ openVacancies: 3, workingPlacements: 2, accruedBaseMinor: 400_000, receivedBaseMinor: 150_000 });
  });
});

describe('the "include inactive" switch of the per-person and per-employer reports', () => {
  it('payback: without inactive people the rows and the totals leave out the rejected candidate C', async () => {
    const report = await paybackReport(db, { onlyActive: true });
    expect(report.rows.map((r) => r.candidateId)).toEqual([id.B, id.A]);
    // A + B only: 3000 + 800 expenses, 40700 reimbursed, 400000 accrued, 150000 received; 150000 + 40700 - 3800
    expect(report.totals).toEqual({
      expensesBaseMinor: 3800,
      reimbursedBaseMinor: 40_700,
      accruedBaseMinor: 400_000,
      receivedBaseMinor: 150_000,
      balanceMinor: 186_900,
    });
    expect((await paybackReport(db, { onlyActive: false })).rows).toHaveLength(3);
    expect((await paybackReport(db)).rows).toHaveLength(3);
  });

  it('employers: without inactive ones an archived employer is left out of rows and totals', async () => {
    await archiveEmployer(db, id.gamma);
    const report = await employersReport(db, { onlyActive: true });
    expect(report.rows.map((r) => r.employerId)).toEqual([id.acme, id.beta]);
    expect(report.totals).toEqual({ openVacancies: 3, workingPlacements: 2, accruedBaseMinor: 400_000, receivedBaseMinor: 150_000 });
    expect((await employersReport(db)).rows).toHaveLength(3);
  });

  it('money by period does not change when people are archived', async () => {
    const before = {
      expenses: await expensesReport(db, { from: '2026-04-01', to: '2026-04-30' }),
      commission: await commissionReport(db, { from: '2026-03-01', to: '2026-05-31' }),
      monthExpenses: await expensesForMonth(db, '2026-04'),
      monthCommission: await commissionForPeriod(db, '2026-05'),
    };
    // 2026-04: B 500 + C 1000; 2026-05 commission: A 100000 + B 50000 (B received)
    expect(before.monthExpenses).toBe(1500);
    expect(before.monthCommission).toEqual({ accruedBaseMinor: 150_000, receivedBaseMinor: 50_000 });

    await setStatus(db, id.C, 'archived');
    const [placementB] = await listPlacements(db, { candidateId: id.B });
    await endPlacement(db, placementB.id, '2026-05-31');
    await setStatus(db, id.B, 'archived');

    expect(await expensesReport(db, { from: '2026-04-01', to: '2026-04-30' })).toEqual(before.expenses);
    expect(await commissionReport(db, { from: '2026-03-01', to: '2026-05-31' })).toEqual(before.commission);
    expect(await expensesForMonth(db, '2026-04')).toBe(before.monthExpenses);
    expect(await commissionForPeriod(db, '2026-05')).toEqual(before.monthCommission);
  });
});

describe('rooms', () => {
  const t = (key: string) => key;
  const periods = [{}, { from: '2026-03-10', to: '2026-04-05' }, { from: '2026-04-01', to: '2026-05-31' }];

  /** Every report and every CSV download of a room, with ids left out (they differ between rooms). */
  async function everything(room: Db) {
    const noIds = (value: unknown) =>
      JSON.parse(JSON.stringify(value, (key, v) => (key === 'candidateId' || key === 'employerId' ? undefined : v)));
    const csv: string[] = [];
    for (const report of REPORT_IDS) {
      for (const range of periods) {
        for (const includeInactive of [false, true]) csv.push(await reportCsv(room, report, { ...range, includeInactive }, t));
      }
    }
    return noIds({
      funnel: await funnelReport(room),
      expenses: await Promise.all(periods.map((p) => expensesReport(room, p))),
      commission: await Promise.all(periods.map((p) => commissionReport(room, p))),
      payback: [await paybackReport(room), await paybackReport(room, { onlyActive: true })],
      employers: [await employersReport(room), await employersReport(room, { onlyActive: true })],
      csv,
    });
  }

  it('shows nothing of room A in room B, and B\'s own data does not change A\'s reports', async () => {
    const beforeA = await everything(db);
    // sanity: A really has money in every report
    expect(beforeA.expenses[0].totalBaseMinor).toBe(4800);
    expect(beforeA.commission[0].totals.accruedBaseMinor).toBe(400_000);
    expect(beforeA.payback[0].rows).toHaveLength(3);
    expect(beforeA.employers[0].rows).toHaveLength(3);

    const b = await addTestRoom(base, 'B');
    // an empty room: same as a database of its own with nothing in it
    expect(await everything(b)).toEqual(await everything(await createTestDb()));
    const funnelB = await funnelReport(b);
    expect(funnelB.stages.every((s) => s.active === 0 && s.reached === 0)).toBe(true);
    expect(funnelB.byStatus).toEqual({ active: 0, archived: 0, rejected: 0, withdrawn: 0 });
    expect(funnelB.totals).toEqual({ active: 0 });
    for (const range of periods) {
      expect(await expensesReport(b, range)).toEqual({ totalBaseMinor: 0, byCategory: [], byCandidate: [] });
      expect(await commissionReport(b, range)).toEqual({ rows: [], totals: { accruedBaseMinor: 0, receivedBaseMinor: 0 } });
    }
    const zeroPayback = { expensesBaseMinor: 0, reimbursedBaseMinor: 0, accruedBaseMinor: 0, receivedBaseMinor: 0, balanceMinor: 0 };
    expect(await paybackReport(b)).toEqual({ rows: [], totals: zeroPayback });
    expect(await paybackReport(b, { onlyActive: true })).toEqual({ rows: [], totals: zeroPayback });
    const zeroEmployers = { openVacancies: 0, workingPlacements: 0, accruedBaseMinor: 0, receivedBaseMinor: 0 };
    expect(await employersReport(b)).toEqual({ rows: [], totals: zeroEmployers });
    expect(await employersReport(b, { onlyActive: true })).toEqual({ rows: [], totals: zeroEmployers });
    expect(await everything(db)).toEqual(beforeA);

    // B gets the same data of its own, plus one more expense: A does not change, B shows only its own
    const idB = await seed(b, 'boss-b');
    await addExpense(b, { candidateId: idB.D, category: 'visa', date: '2026-04-15', amountMinor: 700, currency: 'MDL' }, idB.user);
    expect(await everything(db)).toEqual(beforeA);

    const afterB = await everything(b);
    expect(afterB.expenses[0].totalBaseMinor).toBe(4800 + 700);
    expect(afterB.payback[0].rows).toHaveLength(4);
    expect(afterB.commission).toEqual(beforeA.commission);
    expect(afterB.funnel).toEqual(beforeA.funnel);
    expect(afterB.employers).toEqual(beforeA.employers);
    expect((await employersReport(b)).rows.map((r) => r.employerId)).toEqual([idB.acme, idB.beta, idB.gamma]);
    expect((await paybackReport(b)).rows.map((r) => r.candidateId).sort()).toEqual([idB.A, idB.B, idB.C, idB.D].sort());
  });
});
