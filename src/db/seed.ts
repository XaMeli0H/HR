import { asc, count, eq } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { pathToFileURL } from 'node:url';
import { createDb, DEFAULT_DB_URL, type Db } from '@/db';
import { migrate } from '@/db/migrate';
import { seedBulk } from '@/db/seed-bulk';
import type { ExpenseCategory, ReimbursableBy } from '@/db/enums';
import { candidates, deadlines, documents, employers, expenses, placements, stageHistory, users, vacancies } from '@/db/schema';
import { changeStage, createCandidate, setStatus, type Candidate, type CandidateInput } from '@/features/candidates/service';
import { generateAccruals, listAccruals, markReceived } from '@/features/commission/service';
import { completeDeadline, createDeadline } from '@/features/deadlines/service';
import { addDocument } from '@/features/documents/service';
import { createEmployer, type Employer } from '@/features/employers/service';
import { addReimbursement } from '@/features/expenses/reimbursements';
import { addExpense } from '@/features/expenses/service';
import { createPlacement, listPlacements } from '@/features/placements/service';
import { createUser, getRates, setRate } from '@/features/settings/service';
import { createVacancy, type Vacancy } from '@/features/vacancies/service';
import type { DocumentType } from '@/db/enums';
import { addMonths, dayOf, daysBetween, formatDateTime, monthOf, today } from '@/lib/dates';
import type { Currency } from '@/lib/money';
import { DEFAULT_UPLOAD_DIR } from '@/lib/storage';
import { STAGES, type Stage } from '@/lib/stages';

export const DEMO_LOGIN = 'demo';
export const DEMO_PASSWORD = 'demo12345';

export type SeedResult = { seeded: boolean; createdUser: boolean };

/** `YYYY-MM-DD` shifted by `days` from today (negative = in the past). */
function daysFromToday(days: number): string {
  const [y, m, d] = today().split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** First day of the month `offset` months from the current one, plus a day of month. */
function monthDay(offset: number, day: number): string {
  return `${addMonths(monthOf(today()), offset)}-${String(day).padStart(2, '0')}`;
}

type Ctx = { db: Db; userId: number };

async function createDemoUser(db: Db): Promise<number> {
  const user = await createUser(db, { login: DEMO_LOGIN, name: 'Демо Сотрудник', password: DEMO_PASSWORD });
  return user.id;
}

async function ensureRates(db: Db): Promise<void> {
  const rates = await getRates(db);
  if (!rates.EUR) await setRate(db, 'EUR', 19_500_000);
  if (!rates.USD) await setRate(db, 'USD', 17_800_000);
}

// Employers and vacancies

type Demand = { retail: Employer; agro: Employer; shop: Vacancy; warehouse: Vacancy; field: Vacancy };

async function seedEmployers({ db }: Ctx): Promise<Demand> {
  const retail = await createEmployer(db, {
    name: 'Fresh Market SRL',
    idno: '1018600012345',
    address: 'мун. Кишинёв, ул. Алба Юлия 75',
    contactName: 'Виктория Руссу',
    contactPhone: '+373 22 123 456',
    contactEmail: 'hr@freshmarket.example',
    notes: 'Сеть продуктовых магазинов, 14 точек по стране.',
  });
  const agro = await createEmployer(db, {
    name: 'AgroVest Prim SRL',
    idno: '1021600054321',
    address: 'р-н Орхей, с. Пеляния',
    contactName: 'Андрей Чобану',
    contactPhone: '+373 69 111 222',
    contactEmail: 'office@agrovest.example',
    notes: 'Сельхозпредприятие: овощи, теплицы, сезонные работы.',
  });
  const shop = await createVacancy(db, {
    employerId: retail.id,
    title: 'Продавец-консультант',
    location: 'Кишинёв',
    headcount: 4,
    salaryMinor: 1_100_000,
    salaryCurrency: 'MDL',
    defaultCommissionBps: 1000,
  });
  const warehouse = await createVacancy(db, {
    employerId: retail.id,
    title: 'Комплектовщик склада',
    location: 'Бельцы',
    headcount: 2,
    salaryMinor: 60_000,
    salaryCurrency: 'EUR',
    defaultCommissionBps: 1000,
  });
  const field = await createVacancy(db, {
    employerId: agro.id,
    title: 'Работник теплиц',
    location: 'Орхей',
    headcount: 5,
    salaryMinor: 1_000_000,
    salaryCurrency: 'MDL',
    defaultCommissionBps: 800,
  });
  return { retail, agro, shop, warehouse, field };
}

// Candidates

type PlacementPlan = {
  vacancy: Vacancy;
  startDate: string | null;
  months?: number | null;
  salaryMinor?: number;
  currency?: Currency;
  commissionBps?: number;
};

type Plan = {
  person: CandidateInput;
  stage: Stage;
  placement?: PlacementPlan;
  rejected?: boolean;
};

function plans(d: Demand): Plan[] {
  return [
    {
      person: { firstName: 'Ram', lastName: 'Thapa', country: 'NP', birthDate: '1996-03-14', phone: '+977 98 0000 1111', source: 'Facebook', profession: 'Продавец', languages: 'English, Nepali', passportNumber: 'NP1234567', passportExpiry: monthDay(30, 20) },
      stage: 'search',
    },
    {
      person: { firstName: 'Anil', lastName: 'Kumar', country: 'IN', birthDate: '1992-07-02', phone: '+91 98 7654 3210', source: 'Агент в Дели', profession: 'Грузчик', languages: 'English, Hindi', passportNumber: 'IN7654321' },
      stage: 'selection',
    },
    {
      person: { firstName: 'Rahim', lastName: 'Hossain', country: 'BD', birthDate: '1994-11-23', source: 'Рекомендация', profession: 'Кассир', languages: 'English, Bengali', notes: 'Опыт в супермаркете 3 года.' },
      stage: 'employer_agreement',
      placement: { vacancy: d.shop, startDate: null },
    },
    {
      person: { firstName: 'Bobur', lastName: 'Karimov', country: 'UZ', birthDate: '1990-01-30', source: 'Telegram', profession: 'Работник теплиц', languages: 'Russian, Uzbek', passportNumber: 'UZ2345678', passportExpiry: monthDay(40, 5) },
      stage: 'visa_permit',
      placement: { vacancy: d.field, startDate: null },
    },
    {
      person: { firstName: 'Nimal', lastName: 'Perera', country: 'LK', birthDate: '1989-05-18', source: 'Агент в Коломбо', profession: 'Комплектовщик', languages: 'English, Sinhala' },
      stage: 'relocation',
      placement: { vacancy: d.warehouse, startDate: null },
    },
    {
      person: { firstName: 'Maria', lastName: 'Santos', country: 'PH', birthDate: '1995-09-09', source: 'Facebook', profession: 'Продавец', languages: 'English, Tagalog' },
      stage: 'housing',
      placement: { vacancy: d.shop, startDate: daysFromToday(21) },
    },
    {
      person: { firstName: 'Tariq', lastName: 'Mahmood', country: 'PK', birthDate: '1991-12-04', source: 'Рекомендация', profession: 'Работник теплиц', languages: 'English, Urdu' },
      stage: 'paperwork',
      placement: { vacancy: d.field, startDate: daysFromToday(10) },
    },
    {
      person: { firstName: 'Dilshod', lastName: 'Rakhimov', country: 'UZ', birthDate: '1993-04-27', source: 'Telegram', profession: 'Продавец', languages: 'Russian, Uzbek' },
      stage: 'working',
      placement: { vacancy: d.shop, startDate: daysFromToday(-5), months: 6, salaryMinor: 1_050_000, currency: 'MDL', commissionBps: 1000 },
    },
    {
      person: { firstName: 'Nguyen', lastName: 'Van An', country: 'VN', birthDate: '1990-08-15', source: 'Агент в Ханое', profession: 'Комплектовщик', languages: 'English, Vietnamese' },
      stage: 'commission',
      placement: { vacancy: d.warehouse, startDate: monthDay(-4, 12), months: null, salaryMinor: 62_000, currency: 'EUR', commissionBps: 1000 },
    },
    {
      person: { firstName: 'Sunil', lastName: 'Gurung', country: 'NP', birthDate: '1997-02-11', source: 'Facebook', profession: 'Грузчик', languages: 'English, Nepali', notes: 'Отказался сам: нашёл работу ближе к дому.' },
      stage: 'selection',
      rejected: true,
    },
  ];
}

async function advance(ctx: Ctx, candidate: Candidate, to: Stage): Promise<void> {
  const from = STAGES.indexOf(candidate.stage);
  for (const stage of STAGES.slice(from + 1, STAGES.indexOf(to) + 1)) {
    await changeStage(ctx.db, { candidateId: candidate.id, toStage: stage }, ctx.userId);
  }
}

/** Creates the candidate and walks it through the stages; the placement is created on "employer agreement". */
async function seedCandidate(ctx: Ctx, plan: Plan, agreedAt: string): Promise<Candidate> {
  const created = await createCandidate(ctx.db, { ...plan.person, responsibleUserId: ctx.userId }, ctx.userId);
  const target = STAGES.indexOf(plan.stage);
  const agreement = STAGES.indexOf('employer_agreement');
  await advance(ctx, created, STAGES[Math.min(target, agreement)]);
  if (plan.placement) {
    const p = plan.placement;
    await createPlacement(ctx.db, {
      candidateId: created.id,
      vacancyId: p.vacancy.id,
      agreedAt,
      startDate: p.startDate,
      salaryMinor: p.salaryMinor,
      currency: p.currency,
      commissionBps: p.commissionBps,
      commissionMonths: p.months ?? null,
    });
  }
  const at = { ...created, stage: STAGES[Math.min(target, agreement)] } as Candidate;
  await advance(ctx, at, plan.stage);
  if (plan.rejected) await setStatus(ctx.db, created.id, 'rejected');
  return created;
}

async function seedCandidates(ctx: Ctx, demand: Demand, timeline: Record<string, number[]>, now: number): Promise<Candidate[]> {
  const result: Candidate[] = [];
  const agreement = STAGES.indexOf('employer_agreement');
  for (const plan of plans(demand)) {
    // The placement is agreed on the day the candidate entered "employer agreement".
    const ago = timeline[plan.person.lastName]?.[agreement];
    result.push(await seedCandidate(ctx, plan, shiftDate(dayOf(now), -(ago ?? 0))));
  }
  return result;
}

// Timeline

/** 12:00 local time (application time zone) of the calendar day `days` before the day of `now`. */
function middayAgo(now: number, days: number): number {
  const date = shiftDate(dayOf(now), -days);
  const guess = Date.parse(`${date}T12:00:00Z`);
  // The zone's offset at that moment: its wall-clock reading read back as UTC, minus the instant.
  const [dd, mm, yyyy, hh, min] = formatDateTime(guess).split(/[. :]/).map(Number);
  return guess - (Date.UTC(yyyy, mm - 1, dd, hh, min) - guess);
}

/**
 * Days ago of each history entry (oldest first, one per stage reached), fixed per
 * candidate so that the demo is reproducible. The last number is the days on the
 * current stage. People on "working" and "commission" enter "working" on the
 * placement's start date (`startAgo`), the earlier stages are weeks before it.
 */
function timelines(startAgo: Record<string, number>): Record<string, number[]> {
  const before = (working: number) => [working + 85, working + 75, working + 65, working + 50, working + 35, working + 20, working + 7, working];
  return {
    Thapa: [1],
    Kumar: [12, 4],
    Hossain: [40, 28, 15],
    Karimov: [70, 58, 47, 35],
    Perera: [90, 80, 68, 50, 18],
    Santos: [80, 70, 58, 44, 28, 6],
    Mahmood: [75, 65, 54, 40, 24, 12, 5],
    Rakhimov: [140, 125, 112, 102, 87, 81, 20, startAgo.Rakhimov],
    'Van An': [...before(startAgo['Van An']), 60],
    Gurung: [45, 38],
  };
}

function demoTimelines(demand: Demand, now: number): Record<string, number[]> {
  const startAgo: Record<string, number> = {};
  for (const p of plans(demand)) {
    if (p.person.lastName === 'Rakhimov' || p.person.lastName === 'Van An') {
      startAgo[p.person.lastName] = daysBetween(p.placement!.startDate!, dayOf(now));
    }
  }
  return timelines(startAgo);
}

/**
 * The services stamp every change with "now"; here the stage history (and the
 * candidate's creation, which is its first entry) is moved into the past, at midday.
 */
async function backdateStages(ctx: Ctx, people: Candidate[], days: Record<string, number[]>, now: number): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    for (const person of people) {
      const ago = days[person.lastName];
      const history = await tx.select().from(stageHistory).where(eq(stageHistory.candidateId, person.id)).orderBy(asc(stageHistory.id));
      if (!ago || ago.length !== history.length) throw new Error(`Нет таймлайна для ${person.lastName}`);
      for (let i = 0; i < history.length; i++) {
        if (i > 0 && ago[i] >= ago[i - 1]) throw new Error(`Таймлайн ${person.lastName} не по порядку`);
        await tx.update(stageHistory).set({ at: middayAgo(now, ago[i]) }).where(eq(stageHistory.id, history[i].id));
      }
      await tx.update(candidates).set({ createdAt: middayAgo(now, ago[0]) }).where(eq(candidates.id, person.id));
    }
  });
}

// Money

type ExpenseSpec = {
  category: ExpenseCategory;
  stage: Stage;
  daysAgo: number;
  amountMinor: number;
  currency: Currency;
  reimbursableBy?: ReimbursableBy;
  description: string;
};

async function seedMoney(ctx: Ctx, people: Candidate[]): Promise<void> {
  const byName = (last: string) => people.find((p) => p.lastName === last)!;
  const spend = async (last: string, specs: ExpenseSpec[]) => {
    const expenses = [];
    for (const s of specs) {
      expenses.push(
        await addExpense(
          ctx.db,
          {
            candidateId: byName(last).id,
            category: s.category,
            stage: s.stage,
            date: daysFromToday(-s.daysAgo),
            amountMinor: s.amountMinor,
            currency: s.currency,
            reimbursableBy: s.reimbursableBy,
            description: s.description,
          },
          ctx.userId,
        ),
      );
    }
    return expenses;
  };

  await spend('Kumar', [{ category: 'documents', stage: 'selection', daysAgo: 12, amountMinor: 4_500, currency: 'USD', description: 'Нотариальный перевод диплома' }]);
  await spend('Gurung', [{ category: 'medical', stage: 'selection', daysAgo: 30, amountMinor: 6_000, currency: 'USD', description: 'Медосмотр до отказа' }]);
  await spend('Hossain', [
    { category: 'translation', stage: 'selection', daysAgo: 25, amountMinor: 8_000, currency: 'USD', description: 'Перевод и апостиль документов' },
    { category: 'documents', stage: 'employer_agreement', daysAgo: 15, amountMinor: 35_000, currency: 'MDL', description: 'Справка о несудимости' },
  ]);
  await spend('Karimov', [
    { category: 'visa', stage: 'visa_permit', daysAgo: 20, amountMinor: 18_000, currency: 'EUR', reimbursableBy: 'worker', description: 'Консульский сбор за визу' },
    { category: 'permit', stage: 'visa_permit', daysAgo: 8, amountMinor: 22_000, currency: 'EUR', reimbursableBy: 'employer', description: 'Разрешение на работу' },
  ]);
  await spend('Perera', [
    { category: 'visa', stage: 'visa_permit', daysAgo: 45, amountMinor: 18_000, currency: 'EUR', description: 'Виза D' },
    { category: 'flight', stage: 'relocation', daysAgo: 6, amountMinor: 52_000, currency: 'EUR', reimbursableBy: 'worker', description: 'Билет Коломбо — Кишинёв' },
  ]);
  const [flight] = await spend('Santos', [
    { category: 'flight', stage: 'relocation', daysAgo: 22, amountMinor: 61_000, currency: 'EUR', reimbursableBy: 'worker', description: 'Билет Манила — Кишинёв' },
    { category: 'housing', stage: 'housing', daysAgo: 5, amountMinor: 450_000, currency: 'MDL', description: 'Депозит и первый месяц аренды' },
    { category: 'transport', stage: 'relocation', daysAgo: 21, amountMinor: 2_500, currency: 'USD', description: 'Трансфер из аэропорта' },
  ]);
  await spend('Mahmood', [
    { category: 'flight', stage: 'relocation', daysAgo: 10, amountMinor: 48_000, currency: 'EUR', description: 'Билет Лахор — Кишинёв' },
    { category: 'housing', stage: 'housing', daysAgo: 9, amountMinor: 360_000, currency: 'MDL', description: 'Квартира, первый месяц' },
    { category: 'food', stage: 'housing', daysAgo: 7, amountMinor: 120_000, currency: 'MDL', description: 'Продукты на первую неделю' },
  ]);
  const [permit] = await spend('Rakhimov', [
    { category: 'permit', stage: 'visa_permit', daysAgo: 100, amountMinor: 24_000, currency: 'EUR', reimbursableBy: 'employer', description: 'Разрешение на работу' },
    { category: 'flight', stage: 'relocation', daysAgo: 85, amountMinor: 26_000, currency: 'USD', reimbursableBy: 'worker', description: 'Билет Ташкент — Кишинёв' },
    { category: 'housing', stage: 'housing', daysAgo: 80, amountMinor: 540_000, currency: 'MDL', description: 'Жильё на первые два месяца' },
  ]);
  const [, visaFlight] = await spend('Van An', [
    { category: 'visa', stage: 'visa_permit', daysAgo: 150, amountMinor: 20_000, currency: 'EUR', description: 'Виза D' },
    { category: 'flight', stage: 'relocation', daysAgo: 135, amountMinor: 70_000, currency: 'USD', reimbursableBy: 'worker', description: 'Билет Ханой — Кишинёв' },
    { category: 'housing', stage: 'housing', daysAgo: 130, amountMinor: 600_000, currency: 'MDL', description: 'Жильё на два месяца' },
    { category: 'other', stage: 'paperwork', daysAgo: 120, amountMinor: 85_000, currency: 'MDL', description: 'Оформление вида на жительство' },
  ]);

  // Reimbursements: the worker pays back part of the flights, the employer the permit.
  const pay = (last: string, payer: 'worker' | 'employer', daysAgo: number, amountMinor: number, currency: Currency, expenseId: number, notes: string) =>
    addReimbursement(ctx.db, { candidateId: byName(last).id, payer, date: daysFromToday(-daysAgo), amountMinor, currency, expenseId, notes }, ctx.userId);
  await pay('Santos', 'worker', 2, 20_000, 'EUR', flight.id, 'Первая часть удержана из аванса');
  await pay('Rakhimov', 'employer', 40, 24_000, 'EUR', permit.id, 'Работодатель вернул полную стоимость разрешения');
  await pay('Van An', 'worker', 50, 40_000, 'USD', visaFlight.id, 'Удержано за два месяца');
}

async function seedPlacements(ctx: Ctx, people: Candidate[]): Promise<void> {
  const current = monthOf(today());
  for (const person of people.filter((p) => p.lastName === 'Rakhimov' || p.lastName === 'Van An')) {
    const paid = person.lastName === 'Van An';
    for (const placement of await listPlacements(ctx.db, { candidateId: person.id })) {
      await generateAccruals(ctx.db, placement.id, current);
    }
    // Only the long-working person has been paid (everything before the current month); the new one has just started.
    for (const accrual of await listAccruals(ctx.db, { status: 'accrued' })) {
      if (paid && accrual.candidateId === person.id && accrual.period < current) {
        await markReceived(ctx.db, accrual.id, `${accrual.period}-28`);
      }
    }
  }
}

// Documents

async function seedDocuments(ctx: Ctx, people: Candidate[]): Promise<void> {
  const by = (last: string) => people.find((p) => p.lastName === last)!;
  const encoder = new TextEncoder();
  const add = (last: string, type: DocumentType, title: string, expiresAt: string | null, issuedAt: string | null) =>
    addDocument(
      ctx.db,
      {
        candidateId: by(last).id,
        type,
        title,
        issuedAt,
        expiresAt,
        fileName: `${type}.txt`,
        bytes: encoder.encode(`Демонстрационный файл: ${title}\n`),
        notes: 'Тестовый документ из демо-данных',
      },
      ctx.userId,
    );
  await add('Kumar', 'passport', 'Паспорт (срок истёк)', daysFromToday(-20), '2016-06-01');
  await add('Karimov', 'visa', 'Виза D', daysFromToday(18), daysFromToday(-60));
  await add('Thapa', 'passport', 'Паспорт', monthDay(48, 20), '2022-03-01');
  await add('Santos', 'medical', 'Медицинская справка', daysFromToday(200), daysFromToday(-30));
  await add('Rakhimov', 'work_permit', 'Разрешение на работу', daysFromToday(330), daysFromToday(-35));
}

// Deadlines

async function seedDeadlines(ctx: Ctx, people: Candidate[]): Promise<void> {
  const by = (last: string) => people.find((p) => p.lastName === last)!;
  await createDeadline(ctx.db, { title: 'Подать документы на разрешение', dueDate: daysFromToday(-5), candidateId: by('Karimov').id, assignedUserId: ctx.userId }, ctx.userId);
  await createDeadline(ctx.db, { title: 'Встретить в аэропорту', dueDate: daysFromToday(3), candidateId: by('Perera').id, assignedUserId: ctx.userId, notes: 'Рейс прибывает утром' }, ctx.userId);
  await createDeadline(ctx.db, { title: 'Сверить акты с Fresh Market', dueDate: daysFromToday(20), assignedUserId: ctx.userId }, ctx.userId);
  const done = await createDeadline(ctx.db, { title: 'Заказать перевод диплома', dueDate: daysFromToday(-10), candidateId: by('Hossain').id }, ctx.userId);
  await completeDeadline(ctx.db, done.id);
}

// Entry points

/**
 * Fills a pristine database (no users and no business data) with demo data
 * through the services. Does nothing (`seeded: false`) otherwise.
 */
const PRISTINE_TABLES: SQLiteTable[] = [users, candidates, employers, vacancies, expenses, deadlines, documents, placements];

/** Demo data goes only into a database with no rows in the main tables. */
async function isPristine(db: Db): Promise<boolean> {
  for (const table of PRISTINE_TABLES) {
    const [{ n }] = await db.select({ n: count() }).from(table);
    if (n > 0) return false;
  }
  return true;
}

export type SeedOptions = {
  /** Extra past candidates (mostly archived) for trying the system at size; `HR_SEED_BULK` in the CLI. */
  bulk?: number;
  /** The moment the demo timeline is counted from, ms (default: the current time). For tests. */
  now?: number;
};

export async function seed(db: Db, uploadDir?: string, options: SeedOptions = {}): Promise<SeedResult> {
  await migrate(db);
  if (!(await isPristine(db))) return { seeded: false, createdUser: false };

  const previousDir = process.env.HR_UPLOAD_DIR;
  if (uploadDir) process.env.HR_UPLOAD_DIR = uploadDir;
  try {
    const userId = await createDemoUser(db);
    await ensureRates(db);
    const ctx: Ctx = { db, userId };
    const demand = await seedEmployers(ctx);
    const now = options.now ?? Date.now();
    const timeline = demoTimelines(demand, now);
    const people = await seedCandidates(ctx, demand, timeline, now);
    await backdateStages(ctx, people, timeline, now);
    await seedMoney(ctx, people);
    await seedPlacements(ctx, people);
    await seedDocuments(ctx, people);
    await seedDeadlines(ctx, people);
    if (options.bulk) await seedBulk(db, options.bulk, userId);
    return { seeded: true, createdUser: true };
  } finally {
    if (previousDir === undefined) delete process.env.HR_UPLOAD_DIR;
    else process.env.HR_UPLOAD_DIR = previousDir;
  }
}

/** `HR_SEED_BULK`: unset or empty = 0; otherwise a whole number 1..100000, else null (refused). */
export function bulkCount(value: string | undefined): number | null {
  if (!value?.trim()) return 0;
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 100_000 ? n : null;
}

async function main(): Promise<void> {
  const url = process.env.HR_DB_URL ?? DEFAULT_DB_URL;
  const uploads = process.env.HR_UPLOAD_DIR || DEFAULT_UPLOAD_DIR;
  const bulk = bulkCount(process.env.HR_SEED_BULK);
  if (bulk === null) {
    console.error('HR_SEED_BULK должно быть целым числом от 1 до 100000. Ничего не изменено.');
    process.exitCode = 1;
    return;
  }
  const db = createDb(url);
  const started = Date.now();
  try {
    const result = await seed(db, undefined, { bulk });
    if (!result.seeded) {
      console.error(
        `В базе ${url} уже есть данные. Демо-данные можно загрузить только в пустую базу: ` +
          'укажите отдельную через HR_DB_URL и HR_UPLOAD_DIR. Ничего не изменено.',
      );
      process.exitCode = 1;
      return;
    }
    console.log(`Демо-данные добавлены в ${url}${bulk ? `, плюс ${bulk} прошлых кандидатов` : ''} за ${((Date.now() - started) / 1000).toFixed(1)} с`);
    console.log(`Вход: логин ${DEMO_LOGIN}, пароль ${DEMO_PASSWORD}`);
  } catch (error) {
    console.error(
      `Не удалось загрузить демо-данные: ${error instanceof Error ? error.message : String(error)}\n` +
        `Демо-база теперь неполная. Удалите файл базы ${url} и папку загрузок ${uploads}, затем запустите заново.`,
    );
    process.exitCode = 1;
  } finally {
    (db as unknown as { $client: { close(): void } }).$client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
