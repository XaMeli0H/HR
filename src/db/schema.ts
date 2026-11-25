import { integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { CURRENCIES } from '@/lib/money';
import { STAGES } from '@/lib/stages';

/*
 * Conventions: ids are autoincrement integers; `*Minor` are integer minor units;
 * `*Bps` are hundredths of a percent (10 % = 1000); dates are `YYYY-MM-DD`,
 * periods `YYYY-MM`; timestamps (`*At` except dates) are integer milliseconds.
 */

export const CANDIDATE_STATUSES = ['active', 'rejected', 'withdrawn'] as const;
export const VACANCY_STATUSES = ['open', 'closed'] as const;
export const PLACEMENT_STATUSES = ['agreed', 'working', 'ended', 'cancelled'] as const;
export const ACCRUAL_STATUSES = ['accrued', 'received'] as const;
export const REIMBURSABLE_BY = ['none', 'worker', 'employer'] as const;
export const REIMBURSEMENT_PAYERS = ['worker', 'employer'] as const;
export const EXPENSE_CATEGORIES = [
  'flight',
  'visa',
  'permit',
  'housing',
  'medical',
  'documents',
  'translation',
  'transport',
  'food',
  'other',
] as const;
export const DOCUMENT_TYPES = [
  'passport',
  'visa',
  'work_permit',
  'residence_permit',
  'contract',
  'medical',
  'diploma',
  'criminal_record',
  'insurance',
  'photo',
  'other',
] as const;

const id = () => integer('id').primaryKey({ autoIncrement: true });
const createdAt = () =>
  integer('createdAt')
    .notNull()
    .$defaultFn(() => Date.now());
const currency = (name: string) => text(name, { enum: CURRENCIES }).notNull();

export const users = sqliteTable('users', {
  id: id(),
  login: text('login').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('passwordHash').notNull(),
  createdAt: createdAt(),
});

export const sessions = sqliteTable('sessions', {
  /** sha256 of the cookie token, hex */
  id: text('id').primaryKey(),
  userId: integer('userId')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: integer('expiresAt').notNull(),
});

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export const currencyRates = sqliteTable('currencyRates', {
  currency: text('currency', { enum: CURRENCIES }).primaryKey(),
  /** rate to the base currency × 1 000 000 */
  rateMicro: integer('rateMicro').notNull(),
});

export const candidates = sqliteTable('candidates', {
  id: id(),
  firstName: text('firstName').notNull(),
  lastName: text('lastName').notNull(),
  country: text('country').notNull(),
  birthDate: text('birthDate'),
  phone: text('phone'),
  email: text('email'),
  messenger: text('messenger'),
  passportNumber: text('passportNumber'),
  passportExpiry: text('passportExpiry'),
  source: text('source'),
  profession: text('profession'),
  languages: text('languages'),
  notes: text('notes'),
  stage: text('stage', { enum: STAGES }).notNull().default('search'),
  status: text('status', { enum: CANDIDATE_STATUSES }).notNull().default('active'),
  responsibleUserId: integer('responsibleUserId').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: createdAt(),
  updatedAt: integer('updatedAt')
    .notNull()
    .$defaultFn(() => Date.now()),
});

export const stageHistory = sqliteTable('stageHistory', {
  id: id(),
  candidateId: integer('candidateId')
    .notNull()
    .references(() => candidates.id, { onDelete: 'cascade' }),
  fromStage: text('fromStage', { enum: STAGES }),
  toStage: text('toStage', { enum: STAGES }).notNull(),
  at: integer('at').notNull(),
  userId: integer('userId')
    .notNull()
    .references(() => users.id),
  comment: text('comment'),
});

export const employers = sqliteTable('employers', {
  id: id(),
  name: text('name').notNull(),
  idno: text('idno'),
  address: text('address'),
  contactName: text('contactName'),
  contactPhone: text('contactPhone'),
  contactEmail: text('contactEmail'),
  notes: text('notes'),
  createdAt: createdAt(),
});

export const vacancies = sqliteTable('vacancies', {
  id: id(),
  employerId: integer('employerId')
    .notNull()
    .references(() => employers.id),
  title: text('title').notNull(),
  location: text('location'),
  headcount: integer('headcount').notNull().default(1),
  salaryMinor: integer('salaryMinor'),
  salaryCurrency: currency('salaryCurrency').default('MDL'),
  defaultCommissionBps: integer('defaultCommissionBps'),
  status: text('status', { enum: VACANCY_STATUSES }).notNull().default('open'),
  notes: text('notes'),
});

export const placements = sqliteTable('placements', {
  id: id(),
  candidateId: integer('candidateId')
    .notNull()
    .references(() => candidates.id),
  vacancyId: integer('vacancyId')
    .notNull()
    .references(() => vacancies.id),
  salaryMinor: integer('salaryMinor').notNull(),
  currency: currency('currency'),
  commissionBps: integer('commissionBps').notNull(),
  /** null = commission without an end */
  commissionMonths: integer('commissionMonths'),
  agreedAt: text('agreedAt').notNull(),
  startDate: text('startDate'),
  endDate: text('endDate'),
  status: text('status', { enum: PLACEMENT_STATUSES }).notNull().default('agreed'),
  notes: text('notes'),
});

export const commissionAccruals = sqliteTable(
  'commissionAccruals',
  {
    id: id(),
    placementId: integer('placementId')
      .notNull()
      .references(() => placements.id),
    period: text('period').notNull(),
    baseMinor: integer('baseMinor').notNull(),
    commissionBps: integer('commissionBps').notNull(),
    amountMinor: integer('amountMinor').notNull(),
    currency: currency('currency'),
    baseAmountMinor: integer('baseAmountMinor').notNull(),
    status: text('status', { enum: ACCRUAL_STATUSES }).notNull().default('accrued'),
    receivedAt: text('receivedAt'),
  },
  (t) => [uniqueIndex('commissionAccruals_placement_period').on(t.placementId, t.period)],
);

export const expenses = sqliteTable('expenses', {
  id: id(),
  candidateId: integer('candidateId')
    .notNull()
    .references(() => candidates.id),
  category: text('category', { enum: EXPENSE_CATEGORIES }).notNull(),
  stage: text('stage', { enum: STAGES }),
  date: text('date').notNull(),
  amountMinor: integer('amountMinor').notNull(),
  currency: currency('currency'),
  baseAmountMinor: integer('baseAmountMinor').notNull(),
  description: text('description'),
  /** who is expected to return this expense to the agency */
  reimbursableBy: text('reimbursableBy', { enum: REIMBURSABLE_BY }).notNull().default('none'),
  createdByUserId: integer('createdByUserId')
    .notNull()
    .references(() => users.id),
  createdAt: createdAt(),
});

export const reimbursements = sqliteTable('reimbursements', {
  id: id(),
  candidateId: integer('candidateId')
    .notNull()
    .references(() => candidates.id),
  payer: text('payer', { enum: REIMBURSEMENT_PAYERS }).notNull(),
  date: text('date').notNull(),
  amountMinor: integer('amountMinor').notNull(),
  currency: currency('currency'),
  baseAmountMinor: integer('baseAmountMinor').notNull(),
  expenseId: integer('expenseId').references(() => expenses.id),
  notes: text('notes'),
  createdByUserId: integer('createdByUserId')
    .notNull()
    .references(() => users.id),
  createdAt: createdAt(),
});

export const documents = sqliteTable('documents', {
  id: id(),
  candidateId: integer('candidateId')
    .notNull()
    .references(() => candidates.id),
  type: text('type', { enum: DOCUMENT_TYPES }).notNull(),
  title: text('title'),
  fileName: text('fileName').notNull(),
  storedPath: text('storedPath').notNull(),
  mimeType: text('mimeType').notNull(),
  sizeBytes: integer('sizeBytes').notNull(),
  issuedAt: text('issuedAt'),
  expiresAt: text('expiresAt'),
  notes: text('notes'),
  uploadedByUserId: integer('uploadedByUserId')
    .notNull()
    .references(() => users.id),
  createdAt: createdAt(),
});

export const deadlines = sqliteTable('deadlines', {
  id: id(),
  candidateId: integer('candidateId').references(() => candidates.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  dueDate: text('dueDate').notNull(),
  doneAt: integer('doneAt'),
  assignedUserId: integer('assignedUserId').references(() => users.id, { onDelete: 'set null' }),
  notes: text('notes'),
  createdAt: createdAt(),
});

