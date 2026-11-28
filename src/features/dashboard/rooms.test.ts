import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { changeStage, createCandidate } from '@/features/candidates/service';
import { generateAccruals } from '@/features/commission/service';
import { createDeadline } from '@/features/deadlines/service';
import { createEmployer } from '@/features/employers/service';
import { addExpense } from '@/features/expenses/service';
import { createPlacement } from '@/features/placements/service';
import { createUser } from '@/features/settings/service';
import { createVacancy } from '@/features/vacancies/service';
import { STAGES } from '@/lib/stages';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import { attentionList, commissionForPeriod, expensesForMonth, stageCounts } from './service';

const NOW = Date.UTC(2026, 5, 10, 12);
const TODAY = '2026-06-10';

let a: Db;
let b: Db;

beforeEach(async () => {
  const base = await createBaseTestDb();
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
  const userA = (await createUser(a, { login: 'anna', name: 'Anna', password: 'password1' })).id;
  const person = (firstName: string) => createCandidate(a, { firstName, lastName: 'X', country: 'IN' }, userA);

  const ravi = await person('Ravi');
  await person('Olga');
  await addExpense(a, { candidateId: ravi.id, category: 'other', date: '2026-06-01', amountMinor: 1000, currency: 'MDL' }, userA);
  await createDeadline(a, { candidateId: ravi.id, title: 'Visa', dueDate: '2026-06-05' });

  const employer = await createEmployer(a, { name: 'Acme' });
  const vacancy = await createVacancy(a, { employerId: employer.id, title: 'Welder', defaultCommissionBps: 1000 });
  const p = await createPlacement(a, {
    candidateId: ravi.id,
    vacancyId: vacancy.id,
    agreedAt: '2026-05-01',
    startDate: '2026-05-01',
    salaryMinor: 1_000_000,
    currency: 'MDL',
    commissionBps: 1000,
  });
  await changeStage(a, { candidateId: ravi.id, toStage: 'working' }, userA);
  await generateAccruals(a, p.id, '2026-06');
});

describe('dashboard of another room', () => {
  it('is empty while room A has data', async () => {
    const empty = Object.fromEntries(STAGES.map((s) => [s, 0]));
    expect(await stageCounts(b)).toEqual(empty);
    expect(await expensesForMonth(b, '2026-06')).toBe(0);
    expect(await commissionForPeriod(b, '2026-06')).toEqual({ accruedBaseMinor: 0, receivedBaseMinor: 0 });
    expect(await attentionList(b, { now: NOW, today: TODAY, limit: 10 })).toEqual([]);

    expect(await stageCounts(a)).toMatchObject({ search: 1, working: 1 });
    expect(await expensesForMonth(a, '2026-06')).toBe(1000);
    expect((await commissionForPeriod(a, '2026-06')).accruedBaseMinor).toBeGreaterThan(0);
    const attention = await attentionList(a, { now: NOW, today: TODAY, limit: 10 });
    expect(attention).toHaveLength(2);
    expect(attention.find((r) => r.name === 'Ravi X')?.nextReminder?.title).toBe('Visa');
  });
});
