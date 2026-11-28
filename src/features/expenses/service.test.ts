import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { AppError } from '@/lib/action';
import { addTestRoom, createBaseTestDb, createTestDb } from '@/test/db';
import { createCandidate, setStatus } from '@/features/candidates/service';
import { createUser, setRate } from '@/features/settings/service';
import { addReimbursement, deleteReimbursement, listReimbursements } from './reimbursements';
import { addExpense, deleteExpense, expenseTotals, listExpenses, listExpensesPage, updateExpense } from './service';

let db: Db;
let userId: number;
let ravi: number;
let anna: number;

beforeEach(async () => {
  db = await createTestDb();
  userId = (await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' })).id;
  ravi = (await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, userId)).id;
  anna = (await createCandidate(db, { firstName: 'Anna', lastName: 'Petrova', country: 'UA' }, userId)).id;
  await setRate(db, 'EUR', 19_500_000);
});

const flight = (candidateId: number, extra = {}) => ({
  candidateId,
  category: 'flight' as const,
  date: '2026-03-10',
  amountMinor: 45000,
  currency: 'EUR' as const,
  ...extra,
});

describe('addExpense', () => {
  it('converts by the current rate: 450.00 EUR at 19.50 is 8775.00 MDL', async () => {
    const e = await addExpense(db, flight(ravi), userId);
    expect(e.baseAmountMinor).toBe(877500);
    expect(e.amountMinor).toBe(45000);
  });

  it('keeps a base-currency amount unchanged', async () => {
    const e = await addExpense(db, flight(ravi, { currency: 'MDL', amountMinor: 12345 }), userId);
    expect(e.baseAmountMinor).toBe(12345);
  });

  it('does not touch recorded expenses when the rate changes', async () => {
    const e = await addExpense(db, flight(ravi), userId);
    await setRate(db, 'EUR', 20_000_000);
    const [row] = await listExpenses(db, { candidateId: ravi });
    expect(row.baseAmountMinor).toBe(877500);
    expect(row.id).toBe(e.id);
  });

  it('defaults reimbursableBy to none', async () => {
    expect((await addExpense(db, flight(ravi), userId)).reimbursableBy).toBe('none');
  });

  it('refuses a currency whose rate is not set', async () => {
    await expect(addExpense(db, flight(ravi, { currency: 'USD' }), userId)).rejects.toMatchObject({
      key: 'settings.errors.rateNotSet',
    });
  });

  it('refuses zero, negative and fractional amounts', async () => {
    for (const amountMinor of [0, -5, 10.5]) {
      await expect(addExpense(db, flight(ravi, { amountMinor }), userId)).rejects.toBeInstanceOf(AppError);
    }
  });

  it('refuses an unknown candidate', async () => {
    await expect(addExpense(db, flight(999), userId)).rejects.toMatchObject({ key: 'candidates.errors.notFound' });
  });
});

describe('updateExpense', () => {
  it('recomputes the base amount only when amount or currency changes', async () => {
    const e = await addExpense(db, flight(ravi), userId);
    await setRate(db, 'EUR', 20_000_000);

    const renamed = await updateExpense(db, e.id, { ...flight(ravi), description: 'Chisinau' });
    expect(renamed.baseAmountMinor).toBe(877500);
    expect(renamed.description).toBe('Chisinau');

    const changed = await updateExpense(db, e.id, flight(ravi, { amountMinor: 50000 }));
    expect(changed.baseAmountMinor).toBe(1_000_000);
  });
});

describe('listExpenses and totals', () => {
  it('filters by dates inclusive of both bounds', async () => {
    for (const date of ['2026-03-01', '2026-03-15', '2026-03-31', '2026-04-01']) {
      await addExpense(db, flight(ravi, { date }), userId);
    }
    const rows = await listExpenses(db, { from: '2026-03-01', to: '2026-03-31' });
    expect(rows.map((r) => r.date).sort()).toEqual(['2026-03-01', '2026-03-15', '2026-03-31']);
  });

  it('filters by category and carries the candidate name', async () => {
    await addExpense(db, flight(ravi), userId);
    await addExpense(db, flight(anna, { category: 'visa' }), userId);
    const rows = await listExpenses(db, { category: 'visa' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ candidateId: anna, candidateName: 'Anna Petrova' });
  });

  it('searches by candidate name', async () => {
    await addExpense(db, flight(ravi), userId);
    await addExpense(db, flight(anna), userId);
    expect(await listExpenses(db, { q: 'petr' })).toHaveLength(1);
  });

  it('totals per candidate without mixing candidates', async () => {
    await addExpense(db, flight(ravi), userId);
    await addExpense(db, flight(ravi, { category: 'visa', currency: 'MDL', amountMinor: 10000 }), userId);
    await addExpense(db, flight(anna, { currency: 'MDL', amountMinor: 99900 }), userId);

    const totals = await expenseTotals(db, ravi);
    expect(totals.baseTotalMinor).toBe(887500);
    expect(totals.byCategory).toEqual({ flight: 877500, visa: 10000 });
    expect((await expenseTotals(db, anna)).baseTotalMinor).toBe(99900);
  });

  it('computes the outstanding reimbursement per candidate', async () => {
    await addExpense(db, flight(ravi, { currency: 'MDL', amountMinor: 100000, reimbursableBy: 'worker' }), userId);
    await addExpense(db, flight(ravi, { currency: 'MDL', amountMinor: 78000, reimbursableBy: 'employer' }), userId);
    await addExpense(db, flight(ravi, { currency: 'MDL', amountMinor: 50000 }), userId);
    await addExpense(db, flight(anna, { currency: 'MDL', amountMinor: 70000, reimbursableBy: 'worker' }), userId);
    await addReimbursement(
      db,
      { candidateId: ravi, payer: 'worker', date: '2026-04-01', amountMinor: 50000, currency: 'MDL' },
      userId,
    );
    await addReimbursement(
      db,
      { candidateId: anna, payer: 'worker', date: '2026-04-01', amountMinor: 20000, currency: 'MDL' },
      userId,
    );

    expect(await expenseTotals(db, ravi)).toMatchObject({
      reimbursableBaseMinor: 178000,
      reimbursedBaseMinor: 50000,
      outstandingBaseMinor: 128000,
    });
    expect(await expenseTotals(db, anna)).toMatchObject({
      reimbursableBaseMinor: 70000,
      reimbursedBaseMinor: 20000,
      outstandingBaseMinor: 50000,
    });
  });

  it('never shows a negative outstanding amount', async () => {
    await addExpense(db, flight(ravi, { currency: 'MDL', amountMinor: 10000, reimbursableBy: 'worker' }), userId);
    await addReimbursement(
      db,
      { candidateId: ravi, payer: 'worker', date: '2026-04-01', amountMinor: 30000, currency: 'MDL' },
      userId,
    );
    expect((await expenseTotals(db, ravi)).outstandingBaseMinor).toBe(0);
  });
});

describe('deleteExpense', () => {
  it('deletes an expense', async () => {
    const e = await addExpense(db, flight(ravi), userId);
    await deleteExpense(db, e.id);
    expect(await listExpenses(db, {})).toHaveLength(0);
  });

  it('refuses while reimbursements are linked to it', async () => {
    const e = await addExpense(db, flight(ravi, { reimbursableBy: 'worker' }), userId);
    const r = await addReimbursement(
      db,
      { candidateId: ravi, payer: 'worker', date: '2026-04-01', amountMinor: 100, currency: 'EUR', expenseId: e.id },
      userId,
    );
    await expect(deleteExpense(db, e.id)).rejects.toMatchObject({ key: 'expenses.errors.hasReimbursements' });
    await deleteReimbursement(db, r.id);
    await deleteExpense(db, e.id);
  });
});

describe('reimbursements', () => {
  it('converts by the current rate and lists with filters', async () => {
    const r = await addReimbursement(
      db,
      { candidateId: ravi, payer: 'employer', date: '2026-04-05', amountMinor: 1000, currency: 'EUR' },
      userId,
    );
    expect(r.baseAmountMinor).toBe(19500);
    await addReimbursement(
      db,
      { candidateId: anna, payer: 'worker', date: '2026-05-05', amountMinor: 1000, currency: 'MDL' },
      userId,
    );
    expect(await listReimbursements(db, { candidateId: ravi })).toHaveLength(1);
    expect(await listReimbursements(db, { payer: 'worker' })).toHaveLength(1);
    expect(await listReimbursements(db, { from: '2026-04-05', to: '2026-04-05' })).toHaveLength(1);
  });

  it('refuses a link to another candidate\'s expense and a zero amount', async () => {
    const e = await addExpense(db, flight(anna, { reimbursableBy: 'worker' }), userId);
    const base = { candidateId: ravi, payer: 'worker' as const, date: '2026-04-01', currency: 'MDL' as const };
    await expect(addReimbursement(db, { ...base, amountMinor: 100, expenseId: e.id }, userId)).rejects.toMatchObject({
      key: 'expenses.errors.expenseMismatch',
    });
    await expect(addReimbursement(db, { ...base, amountMinor: 0 }, userId)).rejects.toMatchObject({
      key: 'expenses.errors.amountInvalid',
    });
  });

  it('refuses a missing expense and an expense not marked reimbursable', async () => {
    const plain = await addExpense(db, flight(ravi), userId);
    const base = { candidateId: ravi, payer: 'worker' as const, date: '2026-04-01', currency: 'MDL' as const, amountMinor: 100 };
    await expect(addReimbursement(db, { ...base, expenseId: 9999 }, userId)).rejects.toMatchObject({
      key: 'expenses.errors.expenseNotFound',
    });
    await expect(addReimbursement(db, { ...base, expenseId: plain.id }, userId)).rejects.toMatchObject({
      key: 'expenses.errors.expenseNotReimbursable',
    });
  });
});

describe('input bounds and reimbursable expenses', () => {
  it('refuses an expense or reimbursement above 10 000 000,00, accepts exactly that', async () => {
    const max = 1_000_000_000;
    await expect(addExpense(db, flight(ravi, { amountMinor: max + 1 }), userId)).rejects.toThrow(
      new AppError('common.errors.amountTooLarge', 'amount'),
    );
    const e = await addExpense(db, flight(ravi, { amountMinor: max, currency: 'MDL' }), userId);
    expect(e.baseAmountMinor).toBe(max);
    await expect(updateExpense(db, e.id, flight(ravi, { amountMinor: max + 1 }))).rejects.toThrow(
      new AppError('common.errors.amountTooLarge', 'amount'),
    );
    await expect(
      addReimbursement(db, { candidateId: anna, payer: 'worker', date: '2026-03-10', amountMinor: max + 1, currency: 'EUR' }, userId),
    ).rejects.toThrow(new AppError('common.errors.amountTooLarge', 'amount'));
  });

  it('refuses making an expense not reimbursable while reimbursements are linked to it', async () => {
    const linked = await addExpense(db, flight(ravi, { reimbursableBy: 'worker' }), userId);
    const free = await addExpense(db, flight(anna, { reimbursableBy: 'worker' }), userId);
    await addReimbursement(
      db,
      { candidateId: ravi, payer: 'worker', date: '2026-03-12', amountMinor: 1000, currency: 'EUR', expenseId: linked.id },
      userId,
    );
    await expect(updateExpense(db, linked.id, flight(ravi, { reimbursableBy: 'none' }))).rejects.toThrow(
      new AppError('expenses.errors.reimbursableLinked', 'reimbursableBy'),
    );
    expect((await updateExpense(db, linked.id, flight(ravi, { reimbursableBy: 'employer' }))).reimbursableBy).toBe('employer');
    expect((await updateExpense(db, free.id, flight(anna, { reimbursableBy: 'none' }))).reimbursableBy).toBe('none');
  });
});

describe('listExpensesPage', () => {
  it('shows 50 rows per page while the total covers every matching row, inactive people included', async () => {
    let expected = 0;
    for (let i = 0; i < 120; i++) {
      const amountMinor = 100 + i;
      const candidateId = i % 2 ? ravi : anna;
      await addExpense(db, flight(candidateId, { currency: 'MDL', amountMinor, date: `2026-03-${String((i % 28) + 1).padStart(2, '0')}` }), userId);
      expected += amountMinor;
    }
    await addExpense(db, flight(ravi, { currency: 'MDL', amountMinor: 99_999, date: '2026-04-01' }), userId);
    await setStatus(db, anna, 'archived');

    const page = await listExpensesPage(db, { from: '2026-03-01', to: '2026-03-31', page: 1 });
    expect(page.rows).toHaveLength(50);
    expect(page).toMatchObject({ total: 120, page: 1, pageCount: 3, totalBaseMinor: expected });
    expect(page.rows.reduce((sum, r) => sum + r.baseAmountMinor, 0)).toBeLessThan(expected);
    const last = await listExpensesPage(db, { from: '2026-03-01', to: '2026-03-31', page: 3 });
    expect(last.rows).toHaveLength(20);
    expect(last.totalBaseMinor).toBe(expected);
    expect((await listExpensesPage(db, { q: 'petrova', from: '2026-03-01', to: '2026-03-31' })).total).toBe(60);
  });
});

describe('rooms', () => {
  let a: Db;
  let b: Db;
  let userA: number;
  let userB: number;
  let raviA: number;
  let otherB: number;

  beforeEach(async () => {
    const base = await createBaseTestDb();
    a = await addTestRoom(base, 'A');
    b = await addTestRoom(base, 'B');
    userA = (await createUser(a, { login: 'anna', name: 'Anna', password: 'password1' })).id;
    userB = (await createUser(b, { login: 'ion', name: 'Ion', password: 'password1' })).id;
    raviA = (await createCandidate(a, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, userA)).id;
    otherB = (await createCandidate(b, { firstName: 'Sita', lastName: 'Rao', country: 'IN' }, userB)).id;
    await setRate(a, 'EUR', 19_500_000);
    await setRate(b, 'EUR', 20_000_000);
  });

  const snapshot = async (db: Db) => ({
    expenses: await listExpenses(db),
    reimbursements: await listReimbursements(db),
    totals: await expenseTotals(db, raviA),
  });

  it('keeps the expenses and reimbursements of one room out of another, and refuses touching them', async () => {
    const e = await addExpense(a, flight(raviA, { reimbursableBy: 'worker' }), userA);
    const plain = await addExpense(a, flight(raviA, { category: 'visa', currency: 'MDL', amountMinor: 500 }), userA);
    const r = await addReimbursement(
      a,
      { candidateId: raviA, payer: 'worker', date: '2026-04-01', amountMinor: 100, currency: 'EUR', expenseId: e.id },
      userA,
    );
    const before = await snapshot(a);
    expect(before.expenses).toHaveLength(2);
    expect(before.totals.baseTotalMinor).toBe(877500 + 500);

    expect(await listExpenses(b)).toEqual([]);
    expect(await listExpenses(b, { candidateId: raviA })).toEqual([]);
    expect(await listExpensesPage(b, {})).toMatchObject({ rows: [], total: 0, totalBaseMinor: 0 });
    expect(await listReimbursements(b)).toEqual([]);
    expect(await listReimbursements(b, { candidateId: raviA })).toEqual([]);
    expect(await expenseTotals(b, raviA)).toEqual({
      baseTotalMinor: 0,
      byCategory: {},
      reimbursableBaseMinor: 0,
      reimbursedBaseMinor: 0,
      outstandingBaseMinor: 0,
    });

    await expect(updateExpense(b, e.id, flight(raviA, { amountMinor: 1 }))).rejects.toMatchObject({
      key: 'expenses.errors.notFound',
    });
    await expect(updateExpense(b, plain.id, flight(otherB))).rejects.toBeInstanceOf(AppError);
    await expect(deleteExpense(b, plain.id)).rejects.toMatchObject({ key: 'expenses.errors.notFound' });
    await expect(deleteExpense(b, e.id)).rejects.toBeInstanceOf(AppError);
    await expect(deleteReimbursement(b, r.id)).rejects.toMatchObject({ key: 'expenses.errors.reimbursementNotFound' });

    expect(await snapshot(a)).toEqual(before);
  });

  it('refuses an expense or reimbursement for a candidate of another room', async () => {
    await expect(addExpense(b, flight(raviA), userB)).rejects.toMatchObject({ key: 'candidates.errors.notFound' });
    await expect(
      addReimbursement(b, { candidateId: raviA, payer: 'worker', date: '2026-04-01', amountMinor: 100, currency: 'MDL' }, userB),
    ).rejects.toMatchObject({ key: 'candidates.errors.notFound' });
    expect(await listExpenses(a)).toEqual([]);
    expect(await listReimbursements(a)).toEqual([]);
  });

  it('refuses linking a reimbursement to an expense of another room', async () => {
    const e = await addExpense(a, flight(raviA, { reimbursableBy: 'worker' }), userA);
    await expect(
      addReimbursement(
        b,
        { candidateId: otherB, payer: 'worker', date: '2026-04-01', amountMinor: 100, currency: 'MDL', expenseId: e.id },
        userB,
      ),
    ).rejects.toMatchObject({ key: 'expenses.errors.expenseNotFound' });
    expect(await listReimbursements(b)).toEqual([]);
    // A can still delete it: nothing got linked to it
    await deleteExpense(a, e.id);
  });

  it('uses the rate of its own room and counts its own rows only', async () => {
    const ea = await addExpense(a, flight(raviA), userA);
    const eb = await addExpense(b, flight(otherB), userB);
    expect(ea.baseAmountMinor).toBe(877500);
    expect(eb.baseAmountMinor).toBe(900000);
    expect((await listExpenses(a)).map((x) => x.id)).toEqual([ea.id]);
    expect((await listExpenses(b)).map((x) => x.id)).toEqual([eb.id]);
    expect((await listExpensesPage(a, {})).totalBaseMinor).toBe(877500);
    expect((await expenseTotals(b, otherB)).baseTotalMinor).toBe(900000);
    await deleteExpense(b, eb.id);
    expect((await listExpenses(a)).map((x) => x.id)).toEqual([ea.id]);
  });
});
