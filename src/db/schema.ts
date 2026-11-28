import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { CURRENCIES } from '@/lib/money';
import { STAGES } from '@/lib/stages';
import {
  ACCRUAL_STATUSES,
  CANDIDATE_STATUSES,
  DOCUMENT_TYPES,
  EXPENSE_CATEGORIES,
  PLACEMENT_STATUSES,
  REIMBURSABLE_BY,
  REIMBURSEMENT_PAYERS,
  VACANCY_STATUSES,
} from './enums';

/*
 * Conventions: ids are autoincrement integers; `*Minor` are integer minor units;
 * `*Bps` are hundredths of a percent (10 % = 1000); dates are `YYYY-MM-DD`,
 * periods `YYYY-MM`; timestamps (`*At` except dates) are integer milliseconds.
 *
 * Rooms: one installation holds several rooms (a working one, a demo one, ...), each
 * with its own people, money and staff. Every table of room data has `roomId`, and
 * every query on it names the room: services get a database handle bound to a room
 * (`Db` in `@/db`) and filter by `db.roomId`. There is no default: a row cannot be
 * written without saying whose it is. (No foreign key on `roomId`: SQLite cannot add
 * such a column to an existing table; `deleteRoom` removes a room's rows itself.)
 */

export * from './enums';

const id = () => integer('id').primaryKey({ autoIncrement: true });
const createdAt = () =>
  integer('createdAt')
    .notNull()
    .$defaultFn(() => Date.now());
const currency = (name: string) => text(name, { enum: CURRENCIES }).notNull();
/** The room a row belongs to; see "Rooms" above. */
const roomId = () => integer('roomId').notNull();

export const DEMO_STATES = ['started', 'done'] as const;

export const rooms = sqliteTable('rooms', {
  id: id(),
  name: text('name').notNull(),
  createdAt: createdAt(),
  /** null: no demo data was loaded here; `started`: a load began and never finished */
  demo: text('demo', { enum: DEMO_STATES }),
});

export const users = sqliteTable('users', {
  id: id(),
  login: text('login').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('passwordHash').notNull(),
  createdAt: createdAt(),
  /** set when the user was deactivated (ms); a deactivated user cannot sign in */
  disabledAt: integer('disabledAt'),
  /** the room this employee works in; null = a host, who is above the rooms and may enter any */
  roomId: integer('roomId'),
});

export const sessions = sqliteTable('sessions', {
  /** sha256 of the cookie token, hex */
  id: text('id').primaryKey(),
  userId: integer('userId')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: integer('expiresAt').notNull(),
  /** hosts only: the room this session is working in now (null = on the rooms page) */
  roomId: integer('roomId'),
});

/** Not used since rooms (0003): settings are per room, in `roomSettings`. Kept so old databases migrate. */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/** Not used since rooms (0003): rates are per room, in `roomRates`. Kept so old databases migrate. */
export const currencyRates = sqliteTable('currencyRates', {
  currency: text('currency', { enum: CURRENCIES }).primaryKey(),
  rateMicro: integer('rateMicro').notNull(),
});

export const roomSettings = sqliteTable(
  'roomSettings',
  {
    roomId: roomId(),
    key: text('key').notNull(),
    value: text('value').notNull(),
  },
  (t) => [primaryKey({ columns: [t.roomId, t.key] })],
);

export const roomRates = sqliteTable(
  'roomRates',
  {
    roomId: roomId(),
    currency: text('currency', { enum: CURRENCIES }).notNull(),
    /** rate to the room's base currency × 1 000 000 */
    rateMicro: integer('rateMicro').notNull(),
  },
  (t) => [primaryKey({ columns: [t.roomId, t.currency] })],
);

export const candidates = sqliteTable(
  'candidates',
  {
    id: id(),
    roomId: roomId(),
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
  },
  (t) => [index('candidates_room').on(t.roomId)],
);

export const stageHistory = sqliteTable(
  'stageHistory',
  {
    id: id(),
    roomId: roomId(),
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
  },
  (t) => [index('stageHistory_room').on(t.roomId)],
);

export const employers = sqliteTable(
  'employers',
  {
    id: id(),
    roomId: roomId(),
    name: text('name').notNull(),
    idno: text('idno'),
    address: text('address'),
    contactName: text('contactName'),
    contactPhone: text('contactPhone'),
    contactEmail: text('contactEmail'),
    notes: text('notes'),
    createdAt: createdAt(),
    /** set when the agency stopped working with the employer (ms); hidden by default, fully reversible */
    archivedAt: integer('archivedAt'),
  },
  (t) => [index('employers_room').on(t.roomId)],
);

export const vacancies = sqliteTable(
  'vacancies',
  {
    id: id(),
    roomId: roomId(),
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
  },
  (t) => [index('vacancies_room').on(t.roomId)],
);

export const placements = sqliteTable(
  'placements',
  {
    id: id(),
    roomId: roomId(),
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
  },
  (t) => [index('placements_room').on(t.roomId)],
);

export const commissionAccruals = sqliteTable(
  'commissionAccruals',
  {
    id: id(),
    roomId: roomId(),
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
  (t) => [uniqueIndex('commissionAccruals_placement_period').on(t.placementId, t.period), index('commissionAccruals_room').on(t.roomId)],
);

export const expenses = sqliteTable(
  'expenses',
  {
    id: id(),
    roomId: roomId(),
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
  },
  (t) => [index('expenses_room').on(t.roomId)],
);

export const reimbursements = sqliteTable(
  'reimbursements',
  {
    id: id(),
    roomId: roomId(),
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
  },
  (t) => [index('reimbursements_room').on(t.roomId)],
);

export const documents = sqliteTable(
  'documents',
  {
    id: id(),
    roomId: roomId(),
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
  },
  (t) => [index('documents_room').on(t.roomId)],
);

export const deadlines = sqliteTable(
  'deadlines',
  {
    id: id(),
    roomId: roomId(),
    candidateId: integer('candidateId').references(() => candidates.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    dueDate: text('dueDate').notNull(),
    doneAt: integer('doneAt'),
    assignedUserId: integer('assignedUserId').references(() => users.id, { onDelete: 'set null' }),
    notes: text('notes'),
    createdAt: createdAt(),
  },
  (t) => [index('deadlines_room').on(t.roomId)],
);

