import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, inRoom, type BaseDb, type Db } from '@/db';
import { migrate } from '@/db/migrate';
import { expenses } from '@/db/schema';
import { changeStage, createCandidate, getCandidate, listStageHistory } from '@/features/candidates/service';
import { commissionTotals, generateAccruals, listAccruals, markReceived } from '@/features/commission/service';
import { createRoom } from '@/features/rooms/service';
import { createEmployer } from '@/features/employers/service';
import { addReimbursement } from '@/features/expenses/reimbursements';
import { addExpense, expenseTotals } from '@/features/expenses/service';
import { createPlacement, listPlacements } from '@/features/placements/service';
import { paybackReport } from '@/features/reports/service';
import { createUser, getRates, setRate } from '@/features/settings/service';
import { createVacancy } from '@/features/vacancies/service';
import { addMonths, monthOf, today } from '@/lib/dates';
import { STAGES } from '@/lib/stages';

let dir: string;
let base: BaseDb;
let db: Db;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'hr-acceptance-'));
  base = createDb('file:' + path.join(dir, 'acceptance.db'));
  await migrate(base);
  db = inRoom(base, (await createRoom(base, 'Приёмка')).id);
});

afterAll(async () => {
  (base as unknown as { $client: { close(): void } }).$client.close();
  await rm(dir, { recursive: true, force: true });
});

describe('один кандидат проходит все этапы, расходы и процент считаются верно', () => {
  it('сценарий из анкеты на файловой базе', async () => {
    const user = await createUser(db, { login: 'hr', name: 'Сотрудник', password: 'password123' });

    // Курсы: EUR 19,50 и USD 17,80, базовая валюта MDL.
    await setRate(db, 'EUR', 19_500_000);
    await setRate(db, 'USD', 17_800_000);
    expect(await getRates(db)).toMatchObject({ MDL: 1_000_000, EUR: 19_500_000, USD: 17_800_000 });

    const candidate = await createCandidate(
      db,
      { firstName: 'Ram', lastName: 'Thapa', country: 'NP', profession: 'Продавец' },
      user.id,
    );
    expect(candidate.stage).toBe('search');

    // Расходы: 450,00 EUR + 1 200,00 MDL + 100,00 USD (возвращает работник) = 11 755,00 MDL.
    const date = today();
    await addExpense(db, { candidateId: candidate.id, category: 'flight', stage: 'relocation', date, amountMinor: 45_000, currency: 'EUR' }, user.id);
    await addExpense(db, { candidateId: candidate.id, category: 'housing', stage: 'housing', date, amountMinor: 120_000, currency: 'MDL' }, user.id);
    const usd = await addExpense(
      db,
      { candidateId: candidate.id, category: 'documents', stage: 'paperwork', date, amountMinor: 10_000, currency: 'USD', reimbursableBy: 'worker' },
      user.id,
    );
    expect(usd.baseAmountMinor).toBe(178_000);

    // Этапы по порядку; работодатель, вакансия и трудоустройство — после договорённости и до выхода.
    for (const stage of STAGES.slice(1, 3)) {
      const moved = await changeStage(db, { candidateId: candidate.id, toStage: stage }, user.id);
      expect(moved.stage).toBe(stage);
    }
    const employer = await createEmployer(db, { name: 'Kaufland Moldova SRL' });
    const vacancy = await createVacancy(db, { employerId: employer.id, title: 'Продавец-консультант', salaryMinor: 1_200_000 });
    const startMonth = addMonths(monthOf(today()), -1);
    const placement = await createPlacement(db, {
      candidateId: candidate.id,
      vacancyId: vacancy.id,
      agreedAt: `${addMonths(startMonth, -1)}-10`,
      startDate: `${startMonth}-15`,
      salaryMinor: 1_200_000,
      currency: 'MDL',
      commissionBps: 1000,
      commissionMonths: 3,
    });
    expect(placement.status).toBe('agreed');
    for (const stage of STAGES.slice(3)) {
      const moved = await changeStage(db, { candidateId: candidate.id, toStage: stage }, user.id);
      expect(moved.stage).toBe(stage);
    }
    expect((await getCandidate(db, candidate.id))?.stage).toBe('commission');
    const [working] = await listPlacements(db, { candidateId: candidate.id });
    expect(working.status).toBe('working');

    const history = await listStageHistory(db, candidate.id);
    expect(history).toHaveLength(9);
    expect(history.map((h) => h.toStage)).toEqual([...STAGES]);
    expect(history.map((h) => h.fromStage)).toEqual([null, ...STAGES.slice(0, -1)]);

    // Начисления: три по 1 200,00, повторная генерация ничего не добавляет.
    const upTo = addMonths(startMonth, 3);
    expect(await generateAccruals(db, placement.id, upTo)).toBe(3);
    expect(await generateAccruals(db, placement.id, upTo)).toBe(0);
    const accruals = await listAccruals(db, { placementId: placement.id });
    expect(accruals).toHaveLength(3);
    expect(accruals.map((a) => a.amountMinor)).toEqual([120_000, 120_000, 120_000]);
    const byPeriod = [...accruals].sort((a, b) => a.period.localeCompare(b.period));
    expect(byPeriod.map((a) => a.period)).toEqual([startMonth, addMonths(startMonth, 1), addMonths(startMonth, 2)]);

    // Два начисления получены; возврат 500,00 MDL от работника.
    await markReceived(db, byPeriod[0].id, date);
    await markReceived(db, byPeriod[1].id, date);
    await addReimbursement(db, { candidateId: candidate.id, payer: 'worker', date, amountMinor: 50_000, currency: 'MDL', expenseId: usd.id }, user.id);

    expect(await expenseTotals(db, candidate.id)).toMatchObject({
      baseTotalMinor: 1_175_500,
      reimbursableBaseMinor: 178_000,
      reimbursedBaseMinor: 50_000,
      outstandingBaseMinor: 128_000,
    });
    expect(await commissionTotals(db, candidate.id)).toEqual({ accruedBaseMinor: 360_000, receivedBaseMinor: 240_000 });

    const payback = await paybackReport(db);
    expect(payback.rows.find((r) => r.candidateId === candidate.id)).toMatchObject({
      expensesBaseMinor: 1_175_500,
      reimbursedBaseMinor: 50_000,
      receivedBaseMinor: 240_000,
      balanceMinor: -885_500,
    });
  });

  it('внешние ключи на файловой базе соблюдаются', async () => {
    const user = await createUser(db, { login: 'fk', name: 'FK', password: 'password123' });
    await expect(
      db.insert(expenses).values({
        roomId: db.roomId,
        candidateId: 9999,
        category: 'other',
        date: today(),
        amountMinor: 100,
        currency: 'MDL',
        baseAmountMinor: 100,
        createdByUserId: user.id,
        createdAt: Date.now(),
      }),
    ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/FOREIGN KEY/i) } });
  });
});
