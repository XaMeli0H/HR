import { and, asc, count, eq } from 'drizzle-orm';
import { pathToFileURL } from 'node:url';
import { closeDb, createDb, dbConfig, inRoom, type BaseDb, type Db } from '@/db';
import { migrate } from '@/db/migrate';
import { seedBulk } from '@/db/seed-bulk';
import { seedSearch } from '@/db/seed-search';
import type { ExpenseCategory, ReimbursableBy } from '@/db/enums';
import { candidates, housingBeds, housingLocations, stageHistory } from '@/db/schema';
import { changeStage, createCandidate, setStatus, type Candidate, type CandidateInput } from '@/features/candidates/service';
import { generateAccruals, listAccruals, markReceived } from '@/features/commission/service';
import { addContact } from '@/features/contacts/service';
import { completeDeadline, createDeadline } from '@/features/deadlines/service';
import { addDocument } from '@/features/documents/service';
import { addInteraction, addOffer, updateOfferReaction } from '@/features/employers/crm';
import { createEmployer, type Employer } from '@/features/employers/service';
import { addReimbursement } from '@/features/expenses/reimbursements';
import { addExpense } from '@/features/expenses/service';
import { addCost, createLease } from '@/features/housing/leases';
import {
  addBlock,
  checkIn,
  checkOut,
  createBooking,
  createLocation,
  createProperty,
  createUnit,
  setPlannedCheckOut,
} from '@/features/housing/service';
import { withToday } from '@/features/housing/clock';
import { createPlacement, listPlacements } from '@/features/placements/service';
import { claimDemo, createRoom, getRoom, isRoomEmpty, listRooms, setDemoState } from '@/features/rooms/service';
import { createFirstUser, getRates, hasUsers, setRate } from '@/features/settings/service';
import { addVacancyCandidate, addVacancyFile, updateVacancyCandidate } from '@/features/vacancies/pipeline';
import { createVacancy, type Vacancy } from '@/features/vacancies/service';
import type { DocumentType, VacancyCandidateStage } from '@/db/enums';
import { addMonths, dayOf, daysBetween, middayOf, monthOf } from '@/lib/dates';
import type { Currency } from '@/lib/money';
import { DEFAULT_UPLOAD_DIR } from '@/lib/storage';
import { STAGES, type Stage } from '@/lib/stages';

export const DEMO_LOGIN = 'demo';
export const DEMO_PASSWORD = 'demo12345';

export type SeedResult = { seeded: boolean; createdUser: boolean; /** The demo room, when it was made. */ roomId?: number };

function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

type Ctx = { db: Db; userId: number; /** The instant everything is counted from, ms. */ now: number; /** Its calendar day in the application time zone. */ today: string };

/** `YYYY-MM-DD` shifted by `days` from the seed's today (negative = in the past). */
const daysFromToday = (ctx: { today: string }, days: number) => shiftDate(ctx.today, days);

/** First day of the month `offset` months from the current one, plus a day of month. */
function monthDay(ctx: { today: string }, offset: number, day: number): string {
  return `${addMonths(monthOf(ctx.today), offset)}-${String(day).padStart(2, '0')}`;
}

export const DEMO_NAME = 'Демо Сотрудник';

export type SeedUser = { login: string; name: string; password: string };

export const DEMO_ROOM_NAME = 'Демо';

async function ensureRates(db: Db): Promise<void> {
  const rates = await getRates(db);
  if (!rates.EUR) await setRate(db, 'EUR', 19_500_000);
  if (!rates.USD) await setRate(db, 'USD', 17_800_000);
}

// Employers and vacancies

type Demand = { retail: Employer; agro: Employer; shop: Vacancy; warehouse: Vacancy; field: Vacancy };

async function seedEmployers({ db, today, userId }: Ctx): Promise<Demand> {
  const retail = await createEmployer(db, {
    name: 'Fresh Market SRL',
    salesUserId: userId,
    source: 'Рекомендация',
    contactPosition: 'HR-менеджер',
    idno: '1018600012345',
    address: 'мун. Кишинёв, ул. Алба Юлия 75',
    contactName: 'Виктория Руссу',
    contactPhone: '+373 22 123 456',
    contactEmail: 'hr@freshmarket.example',
    notes: 'Сеть продуктовых магазинов, 14 точек по стране.',
  });
  const agro = await createEmployer(db, {
    name: 'AgroVest Prim SRL',
    salesUserId: userId,
    source: 'Холодный звонок',
    contactPosition: 'Директор',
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
    salaryMaxMinor: 1_400_000,
    salaryBasis: 'net',
    salaryCurrency: 'MDL',
    defaultCommissionBps: 1000,
    direction: 'local',
    acceptedByUserId: userId,
    status: 'in_progress',
    // Opened long ago: shows the "open too long" reminder on the dashboard.
    openedAt: shiftDate(today, -45),
    employmentType: 'full',
    schedule: '5/2, 9:00–18:00',
    requirements: 'Русский или румынский язык, опыт продаж от полугода.',
    duties: 'Консультировать покупателей, выкладывать товар, работать с кассой.',
    contactName: 'Ирина Чобану',
    contactPhone: '+373 69 000 111',
  });
  const warehouse = await createVacancy(db, {
    employerId: retail.id,
    title: 'Комплектовщик склада',
    location: 'Бельцы',
    headcount: 2,
    salaryMinor: 60_000,
    salaryCurrency: 'EUR',
    defaultCommissionBps: 1000,
    // Not handed to a recruiter yet: shows on the dashboard.
    direction: 'local',
    acceptedByUserId: userId,
    urgent: true,
  });
  const field = await createVacancy(db, {
    employerId: agro.id,
    title: 'Работник теплиц',
    location: 'Орхей',
    headcount: 5,
    salaryMinor: 1_000_000,
    salaryCurrency: 'MDL',
    defaultCommissionBps: 800,
    direction: 'foreign',
    acceptedByUserId: userId,
    status: 'in_progress',
    employmentType: 'shift',
  });
  return { retail, agro, shop, warehouse, field };
}

/**
 * Sales history: both clients went through a call and an accepted offer; a third employer is
 * still being worked on and is due for a call soon.
 */
async function seedSales(ctx: Ctx, { retail, agro }: Demand): Promise<void> {
  const { db, userId } = ctx;
  const at = (days: number, hour = 0) => middayOf(daysFromToday(ctx, days)) + hour * 3_600_000;
  await addInteraction(db, { employerId: retail.id, at: at(-62), type: 'call', direction: 'local', result: 'Познакомились, нужны продавцы в Кишинёв' }, userId);
  const retailOffer = await addOffer(db, { employerId: retail.id, title: 'Подбор местного персонала', direction: 'local', sentOn: daysFromToday(ctx, -60) }, null, userId);
  await updateOfferReaction(db, { id: retailOffer.id, reaction: 'accepted', agreedTerms: 'Комиссия 10% от зарплаты за первые 3 месяца; гарантия замены 1 месяц.' }, userId);
  await addInteraction(db, { employerId: agro.id, at: at(-52), type: 'meeting', direction: 'foreign', result: 'Встреча на предприятии, нужны работники в теплицы' }, userId);
  const agroOffer = await addOffer(db, { employerId: agro.id, title: 'Иностранный персонал на сезон', direction: 'foreign', sentOn: daysFromToday(ctx, -50) }, null, userId);
  await updateOfferReaction(db, { id: agroOffer.id, reaction: 'accepted', agreedTerms: 'Комиссия 8%; оформление разрешений за счёт работодателя.' }, userId);

  const build = await createEmployer(db, {
    name: 'BuildCo Construct SRL',
    address: 'мун. Кишинёв, ул. Узинелор 12',
    contactName: 'Сергей Лупу',
    contactPosition: 'Прораб',
    contactPhone: '+373 79 333 444',
    source: 'Сайт',
    salesUserId: userId,
    interest: 'both',
  });
  await addInteraction(db, { employerId: build.id, at: at(-6), type: 'call', result: 'Интересуются, просили прислать условия' }, userId);
  await addOffer(db, { employerId: build.id, title: 'Строители: местные и иностранные', direction: 'both', sentOn: daysFromToday(ctx, -5) }, null, userId);
  await addInteraction(db, { employerId: build.id, at: at(-2), type: 'follow_up', result: 'Изучают, ответят после совещания', nextContactOn: daysFromToday(ctx, 0), nextContactTime: '11:00' }, userId);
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
  /**
   * The candidate's story: days ago of each stage entry, oldest first, one per stage
   * reached (the last one is the current stage). Fixed numbers, so the demo is
   * reproducible. At least 1 (history is at midday, never in the future) and strictly
   * decreasing. A placement is agreed on the day of "employer agreement" and starts on
   * the day of "working"; expenses and documents are dated relative to these entries.
   */
  ago: number[];
  placement?: PlacementPlan;
  rejected?: boolean;
};

function plans(d: Demand, ctx: { today: string }): Plan[] {
  // The two people who work: the new one started 5 days ago, the old one months ago.
  const newStart = daysFromToday(ctx, -5);
  const oldStart = monthDay(ctx, -4, 12);
  const w = daysBetween(oldStart, ctx.today);
  // He moves to "commission" on the day of the first accrual received (the 28th of the start month).
  const toCommission = daysBetween(`${monthOf(oldStart)}-28`, ctx.today);
  return [
    {
      person: { firstName: 'Ram', lastName: 'Thapa', country: 'NP', birthDate: '1996-03-14', phone: '+977 98 0000 1111', source: 'Facebook', profession: 'Продавец', languages: 'English, Nepali', passportNumber: 'NP1234567', passportExpiry: monthDay(ctx, 30, 20) },
      stage: 'search',
      ago: [1],
    },
    {
      person: { firstName: 'Anil', lastName: 'Kumar', country: 'IN', birthDate: '1992-07-02', phone: '+91 98 7654 3210', source: 'Агент в Дели', profession: 'Грузчик', languages: 'English, Hindi', passportNumber: 'IN7654321' },
      stage: 'selection',
      ago: [12, 4],
    },
    {
      person: { firstName: 'Rahim', lastName: 'Hossain', country: 'BD', birthDate: '1994-11-23', source: 'Рекомендация', profession: 'Кассир', languages: 'English, Bengali', notes: 'Опыт в супермаркете 3 года.' },
      stage: 'employer_agreement',
      ago: [40, 28, 15],
      placement: { vacancy: d.shop, startDate: null },
    },
    {
      person: { firstName: 'Bobur', lastName: 'Karimov', country: 'UZ', birthDate: '1990-01-30', source: 'Telegram', profession: 'Работник теплиц', languages: 'Russian, Uzbek', passportNumber: 'UZ2345678', passportExpiry: monthDay(ctx, 40, 5) },
      stage: 'visa_permit',
      ago: [70, 58, 47, 35],
      placement: { vacancy: d.field, startDate: null },
    },
    {
      person: { firstName: 'Nimal', lastName: 'Perera', country: 'LK', birthDate: '1989-05-18', source: 'Агент в Коломбо', profession: 'Комплектовщик', languages: 'English, Sinhala' },
      stage: 'relocation',
      ago: [90, 80, 68, 50, 18],
      placement: { vacancy: d.warehouse, startDate: null },
    },
    {
      person: { firstName: 'Maria', lastName: 'Santos', country: 'PH', birthDate: '1995-09-09', source: 'Facebook', profession: 'Продавец', languages: 'English, Tagalog' },
      stage: 'housing',
      ago: [80, 70, 58, 44, 28, 6],
      placement: { vacancy: d.shop, startDate: daysFromToday(ctx, 21) },
    },
    {
      person: { firstName: 'Tariq', lastName: 'Mahmood', country: 'PK', birthDate: '1991-12-04', source: 'Рекомендация', profession: 'Работник теплиц', languages: 'English, Urdu' },
      stage: 'paperwork',
      ago: [75, 65, 54, 40, 24, 12, 5],
      placement: { vacancy: d.field, startDate: daysFromToday(ctx, 10) },
    },
    {
      person: { firstName: 'Dilshod', lastName: 'Rakhimov', country: 'UZ', birthDate: '1993-04-27', source: 'Telegram', profession: 'Продавец', languages: 'Russian, Uzbek' },
      stage: 'working',
      ago: [140, 125, 112, 102, 87, 81, 20, 5],
      placement: { vacancy: d.shop, startDate: newStart, months: 6, salaryMinor: 1_050_000, currency: 'MDL', commissionBps: 1000 },
    },
    {
      person: { firstName: 'Nguyen', lastName: 'Van An', country: 'VN', birthDate: '1990-08-15', source: 'Агент в Ханое', profession: 'Комплектовщик', languages: 'English, Vietnamese' },
      stage: 'commission',
      ago: [w + 85, w + 75, w + 65, w + 50, w + 35, w + 20, w + 7, w, toCommission],
      placement: { vacancy: d.warehouse, startDate: oldStart, months: null, salaryMinor: 62_000, currency: 'EUR', commissionBps: 1000 },
    },
    {
      person: { firstName: 'Sunil', lastName: 'Gurung', country: 'NP', birthDate: '1997-02-11', source: 'Facebook', profession: 'Грузчик', languages: 'English, Nepali', notes: 'Отказался сам: нашёл работу ближе к дому.' },
      stage: 'selection',
      ago: [45, 38],
      rejected: true,
    },
  ];
}

/** The day the candidate entered `stage` (a reached one). */
function entryDay(ctx: { today: string }, plan: Plan, stage: Stage): string {
  return shiftDate(ctx.today, -plan.ago[STAGES.indexOf(stage)]);
}

async function advance(ctx: Ctx, candidate: Candidate, to: Stage): Promise<void> {
  const from = STAGES.indexOf(candidate.stage);
  for (const stage of STAGES.slice(from + 1, STAGES.indexOf(to) + 1)) {
    await changeStage(ctx.db, { candidateId: candidate.id, toStage: stage }, ctx.userId);
  }
}

/** Creates the candidate and walks it through the stages; the placement is created on "employer agreement". */
async function seedCandidate(ctx: Ctx, plan: Plan): Promise<Candidate> {
  const created = await createCandidate(ctx.db, { ...plan.person, responsibleUserId: ctx.userId }, ctx.userId);
  const target = STAGES.indexOf(plan.stage);
  const agreement = STAGES.indexOf('employer_agreement');
  await advance(ctx, created, STAGES[Math.min(target, agreement)]);
  if (plan.placement) {
    const p = plan.placement;
    await createPlacement(ctx.db, {
      candidateId: created.id,
      vacancyId: p.vacancy.id,
      agreedAt: entryDay(ctx, plan, 'employer_agreement'),
      startDate: p.startDate,
      salaryMinor: p.salaryMinor,
      currency: p.currency,
      commissionBps: p.commissionBps,
      commissionMonths: p.months ?? null,
    });
  }
  const at = { ...created, stage: STAGES[Math.min(target, agreement)] } as Candidate;
  await advance(ctx, at, plan.stage);
  if (plan.rejected) await setStatus(ctx.db, created.id, 'rejected', { reason: 'candidate_declined' });
  return created;
}

async function seedCandidates(ctx: Ctx, list: Plan[]): Promise<Candidate[]> {
  const result: Candidate[] = [];
  for (const plan of list) result.push(await seedCandidate(ctx, plan));
  return result;
}

// Timeline

/**
 * The services stamp every change with "now"; here the stage history (and the
 * candidate's creation, which is its first entry) is moved into the past, at midday.
 */
async function backdateStages(ctx: Ctx, people: Candidate[], list: Plan[]): Promise<void> {
  const { roomId } = ctx.db;
  await ctx.db.transaction(async (tx) => {
    for (const [index, person] of people.entries()) {
      const { ago } = list[index];
      const history = await tx.select().from(stageHistory).where(and(eq(stageHistory.roomId, roomId), eq(stageHistory.candidateId, person.id))).orderBy(asc(stageHistory.id));
      if (ago.length !== history.length) throw new Error(`Таймлайн ${person.lastName} не совпадает с историей этапов`);
      for (let i = 0; i < history.length; i++) {
        if (ago[i] < 1 || (i > 0 && ago[i] >= ago[i - 1])) throw new Error(`Таймлайн ${person.lastName}: дни должны быть не меньше 1 и убывать`);
        await tx.update(stageHistory).set({ at: middayOf(shiftDate(ctx.today, -ago[i])) }).where(and(eq(stageHistory.roomId, roomId), eq(stageHistory.id, history[i].id)));
      }
      await tx.update(candidates).set({ createdAt: middayOf(shiftDate(ctx.today, -ago[0])) }).where(and(eq(candidates.roomId, roomId), eq(candidates.id, person.id)));
    }
  });
}

// Money

type ExpenseSpec = {
  category: ExpenseCategory;
  stage: Stage;
  /** Days after the candidate entered `stage`; must stay inside the stage. */
  after: number;
  amountMinor: number;
  currency: Currency;
  reimbursableBy?: ReimbursableBy;
  description: string;
};

async function seedMoney(ctx: Ctx, people: Candidate[], list: Plan[]): Promise<void> {
  const byName = (last: string) => people.find((p) => p.lastName === last)!;
  const planOf = (last: string) => list.find((p) => p.person.lastName === last)!;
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
            date: shiftDate(entryDay(ctx, planOf(last), s.stage), s.after),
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

  await spend('Kumar', [{ category: 'documents', stage: 'selection', after: 1, amountMinor: 4_500, currency: 'USD', description: 'Нотариальный перевод диплома' }]);
  await spend('Gurung', [{ category: 'medical', stage: 'selection', after: 5, amountMinor: 6_000, currency: 'USD', description: 'Медосмотр до отказа' }]);
  await spend('Hossain', [
    { category: 'translation', stage: 'selection', after: 3, amountMinor: 8_000, currency: 'USD', description: 'Перевод и апостиль документов' },
    { category: 'documents', stage: 'employer_agreement', after: 1, amountMinor: 35_000, currency: 'MDL', description: 'Справка о несудимости' },
  ]);
  await spend('Karimov', [
    { category: 'visa', stage: 'visa_permit', after: 5, amountMinor: 18_000, currency: 'EUR', reimbursableBy: 'worker', description: 'Консульский сбор за визу' },
    { category: 'permit', stage: 'visa_permit', after: 20, amountMinor: 22_000, currency: 'EUR', reimbursableBy: 'employer', description: 'Разрешение на работу' },
  ]);
  await spend('Perera', [
    { category: 'visa', stage: 'visa_permit', after: 5, amountMinor: 18_000, currency: 'EUR', description: 'Виза D' },
    { category: 'flight', stage: 'relocation', after: 12, amountMinor: 52_000, currency: 'EUR', reimbursableBy: 'worker', description: 'Билет Коломбо — Кишинёв' },
  ]);
  const [flight] = await spend('Santos', [
    { category: 'flight', stage: 'relocation', after: 3, amountMinor: 61_000, currency: 'EUR', reimbursableBy: 'worker', description: 'Билет Манила — Кишинёв' },
    { category: 'housing', stage: 'housing', after: 1, amountMinor: 450_000, currency: 'MDL', description: 'Депозит и первый месяц аренды' },
    { category: 'transport', stage: 'relocation', after: 4, amountMinor: 2_500, currency: 'USD', description: 'Трансфер из аэропорта' },
  ]);
  await spend('Mahmood', [
    { category: 'flight', stage: 'relocation', after: 5, amountMinor: 48_000, currency: 'EUR', description: 'Билет Лахор — Кишинёв' },
    { category: 'housing', stage: 'housing', after: 1, amountMinor: 360_000, currency: 'MDL', description: 'Квартира, первый месяц' },
    { category: 'food', stage: 'housing', after: 4, amountMinor: 120_000, currency: 'MDL', description: 'Продукты на первую неделю' },
  ]);
  const [permit] = await spend('Rakhimov', [
    { category: 'permit', stage: 'visa_permit', after: 3, amountMinor: 24_000, currency: 'EUR', reimbursableBy: 'employer', description: 'Разрешение на работу' },
    { category: 'flight', stage: 'relocation', after: 2, amountMinor: 26_000, currency: 'USD', reimbursableBy: 'worker', description: 'Билет Ташкент — Кишинёв' },
    { category: 'housing', stage: 'housing', after: 3, amountMinor: 540_000, currency: 'MDL', description: 'Жильё на первые два месяца' },
  ]);
  const [, visaFlight] = await spend('Van An', [
    { category: 'visa', stage: 'visa_permit', after: 3, amountMinor: 20_000, currency: 'EUR', description: 'Виза D' },
    { category: 'flight', stage: 'relocation', after: 5, amountMinor: 70_000, currency: 'USD', reimbursableBy: 'worker', description: 'Билет Ханой — Кишинёв' },
    { category: 'housing', stage: 'housing', after: 2, amountMinor: 600_000, currency: 'MDL', description: 'Жильё на два месяца' },
    { category: 'other', stage: 'paperwork', after: 3, amountMinor: 85_000, currency: 'MDL', description: 'Оформление вида на жительство' },
  ]);

  // Reimbursements: the worker pays back part of the flights, the employer the permit; never before the expense, never in the future.
  const pay = (last: string, payer: 'worker' | 'employer', after: number, amountMinor: number, currency: Currency, expense: { id: number; date: string }, notes: string) => {
    const date = shiftDate(expense.date, after);
    return addReimbursement(ctx.db, { candidateId: byName(last).id, payer, date: date < ctx.today ? date : ctx.today, amountMinor, currency, expenseId: expense.id, notes }, ctx.userId);
  };
  await pay('Santos', 'worker', 22, 20_000, 'EUR', flight, 'Первая часть удержана из аванса');
  await pay('Rakhimov', 'employer', 45, 24_000, 'EUR', permit, 'Работодатель вернул полную стоимость разрешения');
  await pay('Van An', 'worker', 40, 40_000, 'USD', visaFlight, 'Удержано за два месяца');
}

async function seedPlacements(ctx: Ctx, people: Candidate[]): Promise<void> {
  const current = monthOf(ctx.today);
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

async function seedDocuments(ctx: Ctx, people: Candidate[], list: Plan[]): Promise<void> {
  const by = (last: string) => people.find((p) => p.lastName === last)!;
  const planOf = (last: string) => list.find((p) => p.person.lastName === last)!;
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
  await add('Kumar', 'passport', 'Паспорт (срок истёк)', daysFromToday(ctx, -20), '2016-06-01');
  // Visas and permits are issued while the person is on "visa and permit" (or later).
  await add('Karimov', 'visa', 'Виза D', daysFromToday(ctx, 18), shiftDate(entryDay(ctx, planOf('Karimov'), 'visa_permit'), 5));
  await add('Thapa', 'passport', 'Паспорт', monthDay(ctx, 48, 20), '2022-03-01');
  await add('Santos', 'medical', 'Медицинская справка', daysFromToday(ctx, 200), daysFromToday(ctx, -30));
  const permitIssued = shiftDate(entryDay(ctx, planOf('Rakhimov'), 'visa_permit'), 10);
  await add('Rakhimov', 'work_permit', 'Разрешение на работу', shiftDate(permitIssued, 365), permitIssued);
}

// Work on a vacancy: candidates at their stages with the client's feedback, the description file

async function seedVacancyWork(ctx: Ctx, demand: Demand, people: Candidate[]): Promise<void> {
  const by = (last: string) => people.find((p) => p.lastName === last)!;
  const vacancyId = demand.shop.id;
  const steps: [string, VacancyCandidateStage, string | null][] = [
    ['Kumar', 'interview', 'Собеседование в пятницу, клиент просит резюме на русском.'],
    ['Thapa', 'sent_to_client', null],
    ['Perera', 'rejected', 'Клиенту нужен опыт работы с кассой.'],
  ];
  for (const [last, stage, feedback] of steps) {
    const row = await addVacancyCandidate(ctx.db, vacancyId, by(last).id, ctx.userId);
    await updateVacancyCandidate(ctx.db, row.id, { stage, clientFeedback: feedback }, ctx.userId);
  }
  await addVacancyFile(
    ctx.db,
    vacancyId,
    { fileName: 'Описание вакансии.txt', bytes: new TextEncoder().encode('Демонстрационный файл: описание вакансии от клиента\n') },
    ctx.userId,
  );
}

// Deadlines

async function seedDeadlines(ctx: Ctx, people: Candidate[]): Promise<void> {
  const by = (last: string) => people.find((p) => p.lastName === last)!;
  await createDeadline(ctx.db, { title: 'Подать документы на разрешение', dueDate: daysFromToday(ctx, -5), candidateId: by('Karimov').id, assignedUserId: ctx.userId }, ctx.userId);
  await createDeadline(ctx.db, { title: 'Встретить в аэропорту', dueDate: daysFromToday(ctx, 3), dueTime: '07:30', candidateId: by('Perera').id, assignedUserId: ctx.userId, notes: 'Рейс прибывает утром' }, ctx.userId);
  await createDeadline(ctx.db, { title: 'Сверить акты с Fresh Market', dueDate: daysFromToday(ctx, 20), assignedUserId: ctx.userId }, ctx.userId);
  const done = await createDeadline(ctx.db, { title: 'Заказать перевод диплома', dueDate: daysFromToday(ctx, -10), candidateId: by('Hossain').id }, ctx.userId);
  await completeDeadline(ctx.db, done.id);
}

/** A few calls and messages: one with a missed next contact, one planned ahead. */
async function seedContacts(ctx: Ctx, people: Candidate[]): Promise<void> {
  const by = (last: string) => people.find((p) => p.lastName === last)!;
  const add = (last: string, days: number, channel: 'call' | 'whatsapp' | 'telegram', result: string, next?: number) =>
    addContact(
      ctx.db,
      { candidateId: by(last).id, contactedOn: daysFromToday(ctx, days), channel, result, nextContactOn: next == null ? null : daysFromToday(ctx, next) },
      ctx.userId,
    );
  await add('Karimov', -12, 'call', 'Готов ехать, ждёт разрешение на работу', -2);
  await add('Perera', -3, 'whatsapp', 'Купил билет, прилетает через три дня', 2);
  await add('Hossain', -20, 'telegram', 'Прислал перевод диплома');
}

// Entry points

export type SeedOptions = {
  /** Extra past candidates (mostly archived) for trying the system at size; `HR_SEED_BULK` in the CLI. */
  bulk?: number;
  /** The moment the demo timeline is counted from, ms (default: the current time). For tests. */
  now?: number;
  /** The host account a fresh installation gets (default: `demo` / `demo12345`, for a private computer only). */
  user?: SeedUser;
};

export type DemoHousingResult = 'loaded' | 'notFound' | 'hasHousing' | 'fewPeople';

/**
 * Adds the demo housing (two locations, a house and a flat with residents from the first six
 * candidates of the room, the dormitory) to a room that already has people but no housing yet.
 */
export async function loadDemoHousing(base: BaseDb, roomId: number, userId: number, now = Date.now()): Promise<DemoHousingResult> {
  if (!(await getRoom(base, roomId))) return 'notFound';
  const db = inRoom(base, roomId);
  const [{ n: locations }] = await db.select({ n: count() }).from(housingLocations).where(eq(housingLocations.roomId, roomId));
  if (locations > 0) return 'hasHousing';
  const [{ n: people }] = await db.select({ n: count() }).from(candidates).where(eq(candidates.roomId, roomId));
  if (people < 6) return 'fewPeople';
  const ctx: Ctx = { db, userId, now, today: dayOf(now) };
  await withToday(ctx.today, () => seedHousing(ctx));
  return 'loaded';
}

/**
 * Fills an empty room with the demo data, through the services, as the work of `userId`
 * (a host, or an employee of the room). The caller makes sure the room is empty.
 */
export async function seedRoom(db: Db, userId: number, options: Pick<SeedOptions, 'bulk' | 'now'> = {}): Promise<void> {
  await ensureRates(db);
  const now = options.now ?? Date.now();
  const ctx: Ctx = { db, userId, now, today: dayOf(now) };
  const demand = await seedEmployers(ctx);
  await seedSales(ctx, demand);
  const list = plans(demand, ctx);
  const people = await seedCandidates(ctx, list);
  await backdateStages(ctx, people, list);
  await seedMoney(ctx, people, list);
  await seedPlacements(ctx, people);
  await seedDocuments(ctx, people, list);
  await seedVacancyWork(ctx, demand, people);
  await seedDeadlines(ctx, people);
  await seedContacts(ctx, people);
  await withToday(ctx.today, () => seedHousing(ctx));
  await seedSearch(db, userId, now);
  if (options.bulk) await seedBulk(db, options.bulk, userId);
}

/**
 * Housing: two locations, an own house and a rented flat with its contract and costs, people
 * living there for months and years (one leaving soon, with the next person booked from that
 * day), one who has left, a bed under repair.
 */
async function seedHousing(ctx: Ctx): Promise<void> {
  const { db, userId } = ctx;
  const day = (n: number) => daysFromToday(ctx, n);
  const people = await db
    .select({ id: candidates.id })
    .from(candidates)
    .where(eq(candidates.roomId, db.roomId))
    .orderBy(asc(candidates.id))
    .limit(6);
  if (people.length < 6) return;
  const [p1, p2, p3, p4, p5, p6] = people.map((p) => p.id);
  const bedsOf = async (unitId: number) =>
    (
      await db
        .select({ id: housingBeds.id })
        .from(housingBeds)
        .where(and(eq(housingBeds.roomId, db.roomId), eq(housingBeds.unitId, unitId)))
        .orderBy(asc(housingBeds.id))
    ).map((b) => b.id);

  const chisinau = await createLocation(db, { name: 'Кишинёв', managerUserId: userId }, userId);
  const balti = await createLocation(db, { name: 'Бельцы' }, userId);
  const house = await createProperty(
    db,
    { locationId: chisinau.id, name: 'Дом на Яловенской', address: 'ул. Яловенская, 12', ownership: 'own' },
    userId,
  );
  const flat = await createProperty(
    db,
    {
      locationId: balti.id,
      name: 'Квартира на Индепенденцей',
      address: 'ул. Индепенденцей, 5, кв. 14',
      ownership: 'lease_whole',
      siteContactName: 'Мария (хозяйка)',
      siteContactPhone: '+373 69 000 111',
    },
    userId,
  );
  await createLease(
    db,
    {
      propertyId: flat.id,
      landlordName: 'Мария Чобану',
      startDate: day(-300),
      endDate: day(65),
      noticeDays: 30,
      monthlyMinor: 600_000,
      currency: 'MDL',
      includes: 'вода, отопление',
    },
    userId,
  );
  await addCost(
    db,
    { propertyId: flat.id, period: monthOf(day(-30)), category: 'utilities', amountMinor: 120_000, currency: 'MDL' },
    userId,
  );

  const [h1a, h1b, h1c] = await bedsOf(
    (await createUnit(db, { propertyId: house.id, floor: '1', number: '1', kind: 'male', bedCount: 3 }, userId)).id,
  );
  const [h2a, h2b] = await bedsOf(
    (await createUnit(db, { propertyId: house.id, floor: '2', number: '2', kind: 'mixed', bedCount: 2 }, userId)).id,
  );
  const [f1a, f1b] = await bedsOf(
    (await createUnit(db, { propertyId: flat.id, number: '1', kind: 'female', bedCount: 2 }, userId)).id,
  );

  const charge = { payer: 'employer' as const, monthlyMinor: 150_000, currency: 'MDL' as const };
  // Living here for a year and more, no end date yet.
  await checkIn(db, { bedId: h1a, candidateId: p1, checkInDate: day(-420), plannedCheckOutDate: null, charge }, userId);
  // Leaves in twelve days; the next person is booked from that day.
  const soon = await checkIn(
    db,
    { bedId: h1b, candidateId: p2, checkInDate: day(-180), plannedCheckOutDate: day(40), charge },
    userId,
  );
  await setPlannedCheckOut(db, soon.stay.id, day(12), userId);
  await createBooking(db, { bedId: h1b, candidateId: p6, fromDate: day(12) }, userId);
  // Half a year, paid by the worker.
  await checkIn(
    db,
    {
      bedId: h2a,
      candidateId: p3,
      checkInDate: day(-60),
      plannedCheckOutDate: day(120),
      charge: { payer: 'worker', monthlyMinor: 100_000, currency: 'MDL' },
    },
    userId,
  );
  await checkIn(db, { bedId: f1a, candidateId: p4, checkInDate: day(-30), plannedCheckOutDate: day(335) }, userId);
  // Lived here for two years and has left.
  const left = await checkIn(
    db,
    { bedId: f1b, candidateId: p5, checkInDate: day(-800), plannedCheckOutDate: day(-60) },
    userId,
  );
  await checkOut(db, left.stay.id, day(-60), userId);
  await createBooking(db, { bedId: h2b, guestName: 'Новый сварщик', fromDate: day(5), toDate: day(370) }, userId);
  await addBlock(db, { bedId: h1c, fromDate: day(-3), toDate: day(10), reason: 'Ремонт кровати' }, userId);
  await seedDormitory(ctx, chisinau.id);
}

/**
 * A large dormitory so the dashboard, the timeline and the search show their real size:
 * 4 floors × 10 rooms × 6 beds = 240 beds. Crews are booked by guest name for different
 * spans, a few beds are closed; the pattern is fixed, so the demo is the same every time.
 */
export const DORMITORY_BEDS = 240;

async function seedDormitory(ctx: Ctx, locationId: number): Promise<void> {
  const { db, userId } = ctx;
  const day = (n: number) => daysFromToday(ctx, n);
  const dorm = await createProperty(
    db,
    { locationId, name: 'Общежитие на Мунчештской', address: 'ул. Мунчештская, 140', ownership: 'own' },
    userId,
  );
  await addCost(
    db,
    { propertyId: dorm.id, period: monthOf(day(0)), category: 'utilities', amountMinor: 2_400_000, currency: 'MDL' },
    userId,
  );
  for (let floor = 1; floor <= 4; floor++) {
    for (let room = 1; room <= 10; room++) {
      const n = (floor - 1) * 10 + room;
      const unit = await createUnit(
        db,
        { propertyId: dorm.id, floor: String(floor), number: `${floor}${String(room).padStart(2, '0')}`, kind: n % 3 === 0 ? 'female' : 'male', bedCount: 6 },
        userId,
      );
      const beds = (
        await db
          .select({ id: housingBeds.id })
          .from(housingBeds)
          .where(and(eq(housingBeds.roomId, db.roomId), eq(housingBeds.unitId, unit.id)))
          .orderBy(asc(housingBeds.id))
      ).map((b) => b.id);
      if (n % 13 === 0) {
        await addBlock(db, { bedId: beds[0], fromDate: day(-5), toDate: day(25), reason: 'Ремонт комнаты' }, userId);
        continue;
      }
      // Rooms fill from the top: room n holds a crew on (n % 7) of its beds, arriving soon and staying months.
      const taken = n % 7;
      for (let b = 0; b < taken; b++) {
        await createBooking(
          db,
          { bedId: beds[b], guestName: `Бригада ${floor}-${(room % 4) + 1}`, fromDate: day(1 + (n % 9)), toDate: day(60 + 10 * (n % 12)) },
          userId,
        );
      }
    }
  }
}

export type DemoResult = 'loaded' | 'notEmpty' | 'notFound';

/**
 * Loads the demo data into a room that has no data yet. The room is marked `started`
 * first and `done` at the end: a load that breaks off leaves `started`, and the rooms
 * page says the room is incomplete (delete it and make a new one).
 */
export async function loadDemo(
  base: BaseDb,
  roomId: number,
  userId: number,
  options: Pick<SeedOptions, 'bulk' | 'now'> = {},
): Promise<DemoResult> {
  if (!(await getRoom(base, roomId))) return 'notFound';
  const db = inRoom(base, roomId);
  if (!(await isRoomEmpty(db))) return 'notEmpty';
  // One conditional statement claims the room: of two loads started at once, only one goes on.
  if (!(await claimDemo(base, roomId))) return 'notEmpty';
  await seedRoom(db, userId, options);
  await setDemoState(base, roomId, 'done');
  return 'loaded';
}

/**
 * For the command line (`pnpm db:seed`) on a fresh installation: no accounts and no rooms.
 * Creates the host, a room called "Демо" and loads the demo data into it. Does nothing
 * (`seeded: false`) when the installation already has anything.
 */
export async function seed(base: BaseDb, uploadDir?: string, options: SeedOptions = {}): Promise<SeedResult> {
  await migrate(base);
  if ((await hasUsers(base)) || (await listRooms(base)).length > 0) return { seeded: false, createdUser: false };

  const previousDir = process.env.HR_UPLOAD_DIR;
  if (uploadDir) process.env.HR_UPLOAD_DIR = uploadDir;
  try {
    const host = await createFirstUser(base, options.user ?? { login: DEMO_LOGIN, name: DEMO_NAME, password: DEMO_PASSWORD });
    const room = await createRoom(base, DEMO_ROOM_NAME);
    await loadDemo(base, room.id, host.id, options);
    return { seeded: true, createdUser: true, roomId: room.id };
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
  const { url, authToken } = dbConfig();
  const uploads = process.env.HR_UPLOAD_DIR || DEFAULT_UPLOAD_DIR;
  const bulk = bulkCount(process.env.HR_SEED_BULK);
  if (bulk === null) {
    console.error('HR_SEED_BULK должно быть целым числом от 1 до 100000. Ничего не изменено.');
    process.exitCode = 1;
    return;
  }
  const db = createDb(url, authToken);
  const started = Date.now();
  try {
    const result = await seed(db, undefined, { bulk });
    if (!result.seeded) {
      console.error(
        `В базе ${url} уже есть сотрудники или комнаты. Эта команда — для совсем пустой базы: ` +
          'укажите отдельную через HR_DB_URL и HR_UPLOAD_DIR либо создайте комнату с демо-данными на странице «Комнаты». Ничего не изменено.',
      );
      process.exitCode = 1;
      return;
    }
    console.log(`Демо-данные добавлены в ${url}${bulk ? `, плюс ${bulk} прошлых кандидатов` : ''} за ${((Date.now() - started) / 1000).toFixed(1)} с`);
    console.log(`Вход: логин ${DEMO_LOGIN}, пароль ${DEMO_PASSWORD} (хост; демо-данные лежат в комнате «${DEMO_ROOM_NAME}»)`);
  } catch (error) {
    console.error(
      `Не удалось загрузить демо-данные: ${error instanceof Error ? error.message : String(error)}\n` +
        `Демо-база теперь неполная. Удалите файл базы ${url} и папку загрузок ${uploads}, затем запустите заново.`,
    );
    process.exitCode = 1;
  } finally {
    closeDb(db);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
