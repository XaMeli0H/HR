import { max } from 'drizzle-orm';
import { ALL_ROOMS, type Db } from '@/db';
import type { CandidateStatus, ExpenseCategory } from '@/db/enums';
import {
  candidates,
  commissionAccruals,
  deadlines,
  employers,
  expenses,
  placements,
  stageHistory,
  vacancies,
} from '@/db/schema';
import { accrualPeriods } from '@/features/commission/calc';
import { getRates } from '@/features/settings/service';
import { monthOf, today } from '@/lib/dates';
import { percentOf, toBase, type Currency } from '@/lib/money';
import { STAGES, type Stage } from '@/lib/stages';

/*
 * Past work for trying the system at size: `n` extra candidates the agency no
 * longer works with, spread over about three years. Inserted directly in
 * batched transactions (the services would take minutes), so every invariant
 * the services enforce is kept here by construction: FKs, integer money,
 * baseAmountMinor = toBase(amount, current rate), history in order and ending
 * at the current stage, one accrual per placement and period, amounts as
 * generateAccruals computes them. Deterministic: the same `n` gives the same rows.
 */

const DAY_MS = 86_400_000;
const BATCH = 400;

const FIRST_NAMES = ['Ram', 'Anil', 'Rahim', 'Bobur', 'Nimal', 'Maria', 'Tariq', 'Dilshod', 'Nguyen', 'Sunil', 'Arjun', 'Ali', 'Jose', 'Kamal', 'Rustam', 'Анвар', 'Шахзод', 'Фарход', 'Гульнара', 'Тимур'];
const LAST_NAMES = ['Thapa', 'Kumar', 'Hossain', 'Karimov', 'Perera', 'Santos', 'Mahmood', 'Rakhimov', 'Tran', 'Gurung', 'Singh', 'Khan', 'Reyes', 'Silva', 'Nazarov', 'Юсупов', 'Алиев', 'Турсунов', 'Каримова', 'Расулов'];
const COUNTRIES = ['NP', 'IN', 'BD', 'UZ', 'LK', 'PH', 'PK', 'VN', 'TJ', 'KG'];
const CATEGORIES: ExpenseCategory[] = ['flight', 'visa', 'permit', 'housing', 'medical', 'documents', 'translation', 'transport', 'food', 'other'];
const CURRENCIES: Currency[] = ['MDL', 'EUR', 'USD'];
const PAST_EMPLOYERS = ['Vinăria Codru SRL', 'Construct Grup SA', 'Moldagro Export SRL', 'Textil Nord SRL', 'Logistic Line SRL', 'Hotel Central SRL'];

/** Small deterministic PRNG (mulberry32). */
function random(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    next,
    int: (min: number, maxIncl: number) => min + Math.floor(next() * (maxIncl - min + 1)),
    pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)],
  };
}

const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const msOf = (date: string) => Date.parse(`${date}T12:00:00Z`);

async function nextId(db: Db, table: typeof candidates | typeof placements | typeof employers | typeof vacancies): Promise<number> {
  // Ids are numbered across all rooms.
  const [row] = await db.select({ id: max(table.id) }).from(table).where(ALL_ROOMS);
  return (row?.id ?? 0) + 1;
}

/** Inserts rows in chunks inside one transaction per table. */
async function insertAll<T extends Record<string, unknown>>(
  db: Db,
  table: Parameters<Db['insert']>[0],
  rows: T[],
): Promise<void> {
  if (rows.length === 0) return;
  await db.transaction(async (tx) => {
    for (let i = 0; i < rows.length; i += BATCH) {
      await tx.insert(table).values(rows.slice(i, i + BATCH) as never);
    }
  });
}

export async function seedBulk(db: Db, n: number, userId: number): Promise<void> {
  if (!Number.isSafeInteger(n) || n <= 0) return;
  const rand = random(n);
  const rates = await getRates(db);
  const rateOf = (c: Currency) => (c === 'MDL' ? 1_000_000 : rates[c]);
  const todayMs = msOf(today());
  // Everything of the past people ends at least 40 days ago, so received accruals are never dated in the future.
  const latestMs = todayMs - 40 * DAY_MS;

  // Past employers: two thirds archived. All their vacancies are closed.
  let employerId = await nextId(db, employers);
  let vacancyId = await nextId(db, vacancies);
  const employerRows: (typeof employers.$inferInsert)[] = [];
  const vacancyRows: (typeof vacancies.$inferInsert)[] = [];
  for (const [i, name] of PAST_EMPLOYERS.entries()) {
    employerRows.push({ roomId: db.roomId,
      id: employerId,
      name,
      notes: 'Прошлый работодатель (массовые демо-данные)',
      createdAt: todayMs - 1100 * DAY_MS,
      archivedAt: i % 3 === 2 ? null : todayMs - rand.int(40, 300) * DAY_MS,
    });
    for (const title of ['Рабочий', 'Помощник']) {
      vacancyRows.push({ roomId: db.roomId, id: vacancyId++, employerId, title, headcount: 10, salaryMinor: 900_000, salaryCurrency: 'MDL', defaultCommissionBps: 1000, status: 'closed' });
    }
    employerId++;
  }
  const pastVacancies = vacancyRows.map((v) => v.id!);

  let candidateId = await nextId(db, candidates);
  let placementId = await nextId(db, placements);
  const candidateRows: (typeof candidates.$inferInsert)[] = [];
  const historyRows: (typeof stageHistory.$inferInsert)[] = [];
  const expenseRows: (typeof expenses.$inferInsert)[] = [];
  const placementRows: (typeof placements.$inferInsert)[] = [];
  const accrualRows: (typeof commissionAccruals.$inferInsert)[] = [];
  const deadlineRows: (typeof deadlines.$inferInsert)[] = [];

  for (let i = 0; i < n; i++) {
    const id = candidateId++;
    const placed = i % 3 === 0;
    const roll = rand.next();
    const status: CandidateStatus = placed || roll < 0.8 ? 'archived' : roll < 0.9 ? 'rejected' : 'withdrawn';

    // Stage walk: placed people reach "working" (some "commission"), the others stop earlier.
    const lastIndex = placed
      ? STAGES.indexOf(rand.next() < 0.5 ? 'commission' : 'working')
      : rand.int(0, STAGES.indexOf('paperwork'));
    const stages = STAGES.slice(0, lastIndex + 1);
    const steps = stages.map(() => rand.int(3, 25));
    const workDays = placed ? rand.int(60, 240) : 0;
    const span = steps.reduce((a, b) => a + b, 0) + workDays;
    // Start somewhere in the last ~3 years so that the whole story ends before `latestMs`.
    const startMs = latestMs - (span + rand.int(0, Math.max(0, 1095 - span))) * DAY_MS - rand.int(0, DAY_MS - 1);

    let at = startMs;
    const when = new Map<Stage, number>();
    stages.forEach((stage, k) => {
      if (k > 0) at += steps[k] * DAY_MS;
      when.set(stage, at);
      historyRows.push({ roomId: db.roomId, candidateId: id, fromStage: k === 0 ? null : stages[k - 1], toStage: stage, at, userId });
    });
    const stage = stages[stages.length - 1];

    const firstName = rand.pick(FIRST_NAMES);
    const lastName = `${rand.pick(LAST_NAMES)}-${String(i + 1).padStart(4, '0')}`;
    candidateRows.push({ roomId: db.roomId,
      id,
      firstName,
      lastName,
      country: rand.pick(COUNTRIES),
      phone: `+${rand.int(100, 999)} ${rand.int(10_000_000, 99_999_999)}`,
      passportNumber: `P${String(id).padStart(7, '0')}`,
      passportExpiry: i % 10 === 0 ? dateOf(todayMs + rand.int(-200, 400) * DAY_MS) : null,
      source: rand.pick(['Facebook', 'Telegram', 'Рекомендация', 'Агент']),
      notes: 'Прошлое сотрудничество (массовые демо-данные)',
      stage,
      status,
      responsibleUserId: userId,
      createdAt: startMs,
      updatedAt: at,
    });

    // 2–4 expenses on stages the person reached.
    for (let k = rand.int(2, 4); k > 0; k--) {
      const expenseStage = rand.pick(stages);
      const date = dateOf(when.get(expenseStage)! + rand.int(0, 2) * DAY_MS);
      const currency = rand.pick(CURRENCIES);
      const amountMinor = currency === 'MDL' ? rand.int(20_000, 900_000) : rand.int(2_000, 80_000);
      expenseRows.push({ roomId: db.roomId,
        candidateId: id,
        category: rand.pick(CATEGORIES),
        stage: expenseStage,
        date,
        amountMinor,
        currency,
        baseAmountMinor: toBase(amountMinor, rateOf(currency)),
        reimbursableBy: 'none',
        createdByUserId: userId,
        createdAt: msOf(date),
      });
    }

    if (placed) {
      const startDate = dateOf(when.get('working')!);
      const endDate = dateOf(when.get(stage)! + workDays * DAY_MS);
      const salaryMinor = rand.pick([800_000, 950_000, 1_100_000, 1_250_000]);
      const commissionBps = rand.pick([800, 1000, 1200]);
      const commissionMonths = 6;
      placementRows.push({ roomId: db.roomId,
        id: placementId,
        candidateId: id,
        vacancyId: rand.pick(pastVacancies),
        salaryMinor,
        currency: 'MDL',
        commissionBps,
        commissionMonths,
        agreedAt: dateOf(when.get('employer_agreement')!),
        startDate,
        endDate,
        status: 'ended',
      });
      const amountMinor = percentOf(salaryMinor, commissionBps);
      for (const period of accrualPeriods(startDate, endDate, commissionMonths, monthOf(endDate))) {
        accrualRows.push({ roomId: db.roomId,
          placementId,
          period,
          baseMinor: salaryMinor,
          commissionBps,
          amountMinor,
          currency: 'MDL',
          baseAmountMinor: toBase(amountMinor, rateOf('MDL')),
          status: 'received',
          receivedAt: `${period}-28`,
        });
      }
      placementId++;
    }

    // Forgotten open deadlines of past people: they must never show up as reminders.
    if (i % 25 === 0) {
      deadlineRows.push({ roomId: db.roomId, candidateId: id, title: 'Позвонить по документам', dueDate: dateOf(at + 10 * DAY_MS), assignedUserId: userId, createdAt: at });
    }
  }

  await insertAll(db, employers, employerRows);
  await insertAll(db, vacancies, vacancyRows);
  await insertAll(db, candidates, candidateRows);
  await insertAll(db, stageHistory, historyRows);
  await insertAll(db, expenses, expenseRows);
  await insertAll(db, placements, placementRows);
  await insertAll(db, commissionAccruals, accrualRows);
  await insertAll(db, deadlines, deadlineRows);
}
