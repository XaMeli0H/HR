import { type AnySQLiteColumn, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { LOCALES } from '@/i18n/config';
import { CURRENCIES } from '@/lib/money';
import { STAGES } from '@/lib/stages';
import {
  ACCRUAL_STATUSES,
  CANDIDATE_STATUSES,
  CONTACT_CHANNELS,
  DOCUMENT_TYPES,
  EXPENSE_CATEGORIES,
  GENDERS,
  HOUSING_BOOKING_STATUSES,
  HOUSING_CHARGE_PAYERS,
  HOUSING_CHECKOUT_SOURCES,
  HOUSING_COST_CATEGORIES,
  HOUSING_EVENT_TYPES,
  HOUSING_LEASE_STATUSES,
  HOUSING_OWNERSHIPS,
  HOUSING_UNIT_KINDS,
  PLACEMENT_STATUSES,
  REJECTION_REASONS,
  REIMBURSABLE_BY,
  REIMBURSEMENT_PAYERS,
  VACANCY_STATUSES,
  EMPLOYMENT_TYPES,
  SALARY_BASES,
  VACANCY_CANDIDATE_STAGES,
  EMPLOYER_INTERACTION_TYPES,
  EMPLOYER_INTERESTS,
  EMPLOYER_REFUSAL_REASONS,
  EMPLOYER_STATUSES,
  OFFER_REACTIONS,
  RECRUITMENT_DIRECTIONS,
  PAGE_TIMING_KINDS,
  SEARCH_CONDITION_KINDS,
  SEARCH_CONDITION_ORIGINS,
  SEARCH_CONDITION_STATES,
  SEARCH_MATCH_REASONS,
  SEARCH_QUEUE_STATES,
  SEARCH_RATINGS,
  SEARCH_REQUEST_KINDS,
  SEARCH_REQUEST_STATES,
  SEARCH_SOURCE_KINDS,
  SEARCH_USAGE_STATES,
  SEARCH_USAGE_STEPS,
  SEARCH_VERDICTS,
  type SearchAnswerValue,
  type SearchConditionKind,
  type SearchContactType,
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
  /** takes requests from clients: offered as «who took the vacancy» and as sales manager */
  isSales: integer('isSales', { mode: 'boolean' }).notNull().default(false),
  /** fills vacancies: offered as «responsible recruiter» of vacancies and candidates */
  isRecruiter: integer('isRecruiter', { mode: 'boolean' }).notNull().default(false),
  /** the room's owner: manages its employees (a host may do that in any room) */
  isOwner: integer('isOwner', { mode: 'boolean' }).notNull().default(false),
});

/** One-time links by which a person sets their own password; using one removes all links of that person. */
export const passwordLinks = sqliteTable('passwordLinks', {
  /** sha256 of the token in the link, hex */
  id: text('id').primaryKey(),
  userId: integer('userId')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind', { enum: ['invite', 'reset'] }).notNull(),
  createdAt: createdAt(),
  expiresAt: integer('expiresAt').notNull(),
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
    /** ISO code, or the typed name of a country that has none */
    country: text('country').notNull(),
    birthDate: text('birthDate'),
    phone: text('phone'),
    email: text('email'),
    messenger: text('messenger'),
    passportNumber: text('passportNumber'),
    passportExpiry: text('passportExpiry'),
    source: text('source'),
    profession: text('profession'),
    /** free text written before the choice of languages; kept as it was */
    languages: text('languages'),
    /** chosen languages as `ru,ro,en` (see `parseLanguages`) */
    languageCodes: text('languageCodes'),
    /** optional; used only to warn when a room's kind does not fit */
    gender: text('gender', { enum: GENDERS }),
    notes: text('notes'),
    desiredSalaryMinor: integer('desiredSalaryMinor'),
    /** set only together with `desiredSalaryMinor` */
    desiredSalaryCurrency: text('desiredSalaryCurrency', { enum: CURRENCIES }),
    experience: text('experience'),
    stage: text('stage', { enum: STAGES }).notNull().default('search'),
    status: text('status', { enum: CANDIDATE_STATUSES }).notNull().default('active'),
    /** set only while the status is `rejected` */
    rejectionReason: text('rejectionReason', { enum: REJECTION_REASONS }),
    rejectionComment: text('rejectionComment'),
    responsibleUserId: integer('responsibleUserId').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** the recruiter who found the candidate */
    attractedByUserId: integer('attractedByUserId').references(() => users.id, { onDelete: 'set null' }),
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
  (t) => [index('stageHistory_room').on(t.roomId), index('stageHistory_candidate').on(t.candidateId)],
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
    contactPosition: text('contactPosition'),
    /** the sales manager responsible for the client */
    salesUserId: integer('salesUserId').references(() => users.id, { onDelete: 'set null' }),
    /** `YYYY-MM-DD`; set by the first history entry when empty */
    firstContactOn: text('firstContactOn'),
    source: text('source'),
    interest: text('interest', { enum: EMPLOYER_INTERESTS }),
    status: text('status', { enum: EMPLOYER_STATUSES }).notNull().default('new'),
    /** the next planned contact, `YYYY-MM-DD`; required while the status is `callback` */
    nextContactOn: text('nextContactOn'),
    /** optional time of the next contact, `HH:MM` */
    nextContactTime: text('nextContactTime'),
    /** set only while the status is `refused` */
    refusalReason: text('refusalReason', { enum: EMPLOYER_REFUSAL_REASONS }),
    refusalComment: text('refusalComment'),
    /** when the status last changed (ms) */
    statusChangedAt: integer('statusChangedAt'),
  },
  (t) => [index('employers_room').on(t.roomId)],
);

/** History of work with an employer: every call, message, meeting, offer and status change. */
export const employerInteractions = sqliteTable(
  'employerInteractions',
  {
    id: id(),
    roomId: roomId(),
    employerId: integer('employerId')
      .notNull()
      .references(() => employers.id, { onDelete: 'cascade' }),
    /** when it happened (ms), date and time */
    at: integer('at').notNull(),
    type: text('type', { enum: EMPLOYER_INTERACTION_TYPES }).notNull(),
    direction: text('direction', { enum: EMPLOYER_INTERESTS }),
    result: text('result').notNull(),
    comment: text('comment'),
    nextContactOn: text('nextContactOn'),
    nextContactTime: text('nextContactTime'),
    /** the manager who did it */
    userId: integer('userId').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('employerInteractions_room').on(t.roomId), index('employerInteractions_employer').on(t.employerId)],
);

/** Commercial offers sent to an employer; never overwritten, so the history stays. */
export const employerOffers = sqliteTable(
  'employerOffers',
  {
    id: id(),
    roomId: roomId(),
    employerId: integer('employerId')
      .notNull()
      .references(() => employers.id, { onDelete: 'cascade' }),
    /** which offer was sent */
    title: text('title').notNull(),
    direction: text('direction', { enum: EMPLOYER_INTERESTS }),
    sentOn: text('sentOn').notNull(),
    reaction: text('reaction', { enum: OFFER_REACTIONS }).notNull().default('none'),
    reactionComment: text('reactionComment'),
    /** the terms agreed with the client */
    agreedTerms: text('agreedTerms'),
    fileName: text('fileName'),
    storedPath: text('storedPath'),
    mimeType: text('mimeType'),
    sizeBytes: integer('sizeBytes'),
    userId: integer('userId').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: integer('updatedAt')
      .notNull()
      .$defaultFn(() => Date.now()),
  },
  (t) => [index('employerOffers_room').on(t.roomId), index('employerOffers_employer').on(t.employerId)],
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
    status: text('status', { enum: VACANCY_STATUSES })
      .notNull()
      .default('new')
      // Old databases keep the column default `open` (see 0005): the application always sends it.
      .$defaultFn(() => 'new'),
    notes: text('notes'),
    /** dates `YYYY-MM-DD`; null on vacancies made before 0005 */
    openedAt: text('openedAt'),
    searchFrom: text('searchFrom'),
    searchUntil: text('searchUntil'),
    employmentType: text('employmentType', { enum: EMPLOYMENT_TYPES }),
    schedule: text('schedule'),
    requirements: text('requirements'),
    duties: text('duties'),
    conditions: text('conditions'),
    /** the employer's person for this vacancy (the employer card has a general contact) */
    contactName: text('contactName'),
    contactPhone: text('contactPhone'),
    /** `salaryMinor` is the lower bound ("from"); this is the upper one, same currency */
    salaryMaxMinor: integer('salaryMaxMinor'),
    salaryBasis: text('salaryBasis', { enum: SALARY_BASES }),
    /** fixed recruitment fee agreed with the client, in `salaryCurrency` */
    recruitmentFeeMinor: integer('recruitmentFeeMinor'),
    responsibleUserId: integer('responsibleUserId').references(() => users.id, { onDelete: 'set null' }),
    /** the outcome written when the vacancy is closed or cancelled */
    result: text('result'),
    /** local or foreign staff; null on vacancies made before the CRM */
    direction: text('direction', { enum: RECRUITMENT_DIRECTIONS }),
    /** the sales manager who took the vacancy from the client */
    acceptedByUserId: integer('acceptedByUserId').references(() => users.id, { onDelete: 'set null' }),
    /** marked urgent by the team; shown first and counted on the dashboard */
    urgent: integer('urgent', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [index('vacancies_room').on(t.roomId), index('vacancies_employer').on(t.employerId)],
);

/** Recruiters of a vacancy besides the first one (`vacancies.responsibleUserId`). */
export const vacancyRecruiters = sqliteTable(
  'vacancyRecruiters',
  {
    id: id(),
    roomId: roomId(),
    vacancyId: integer('vacancyId')
      .notNull()
      .references(() => vacancies.id),
    userId: integer('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (t) => [
    index('vacancyRecruiters_room').on(t.roomId),
    uniqueIndex('vacancyRecruiters_pair').on(t.vacancyId, t.userId),
  ],
);

/** Candidates considered for a vacancy: one row per pair, with the client's feedback. */
export const vacancyCandidates = sqliteTable(
  'vacancyCandidates',
  {
    id: id(),
    roomId: roomId(),
    vacancyId: integer('vacancyId')
      .notNull()
      .references(() => vacancies.id),
    candidateId: integer('candidateId')
      .notNull()
      .references(() => candidates.id),
    stage: text('stage', { enum: VACANCY_CANDIDATE_STAGES }).notNull().default('proposed'),
    clientFeedback: text('clientFeedback'),
    addedByUserId: integer('addedByUserId').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: integer('updatedAt')
      .notNull()
      .$defaultFn(() => Date.now()),
  },
  (t) => [
    index('vacancyCandidates_room').on(t.roomId),
    uniqueIndex('vacancyCandidates_pair').on(t.vacancyId, t.candidateId),
    index('vacancyCandidates_candidate').on(t.candidateId),
  ],
);

/** Files of a vacancy: its description from the client and anything else. */
export const vacancyFiles = sqliteTable(
  'vacancyFiles',
  {
    id: id(),
    roomId: roomId(),
    vacancyId: integer('vacancyId')
      .notNull()
      .references(() => vacancies.id),
    fileName: text('fileName').notNull(),
    storedPath: text('storedPath').notNull(),
    mimeType: text('mimeType').notNull(),
    sizeBytes: integer('sizeBytes').notNull(),
    uploadedByUserId: integer('uploadedByUserId').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('vacancyFiles_room').on(t.roomId)],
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
  (t) => [index('placements_room').on(t.roomId), index('placements_candidate').on(t.candidateId)],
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
  (t) => [index('expenses_room').on(t.roomId), index('expenses_candidate').on(t.candidateId)],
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
  (t) => [index('reimbursements_room').on(t.roomId), index('reimbursements_candidate').on(t.candidateId)],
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
  (t) => [index('documents_room').on(t.roomId), index('documents_candidate').on(t.candidateId)],
);

/** Contact log: every conversation with a candidate and what came of it. */
export const candidateContacts = sqliteTable(
  'candidateContacts',
  {
    id: id(),
    roomId: roomId(),
    candidateId: integer('candidateId')
      .notNull()
      .references(() => candidates.id, { onDelete: 'cascade' }),
    contactedOn: text('contactedOn').notNull(),
    channel: text('channel', { enum: CONTACT_CHANNELS }).notNull(),
    result: text('result').notNull(),
    nextContactOn: text('nextContactOn'),
    userId: integer('userId').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('candidateContacts_room').on(t.roomId), index('candidateContacts_candidate').on(t.candidateId)],
);

export const deadlines = sqliteTable(
  'deadlines',
  {
    id: id(),
    roomId: roomId(),
    candidateId: integer('candidateId').references(() => candidates.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    dueDate: text('dueDate').notNull(),
    /** optional time, `HH:MM` */
    dueTime: text('dueTime'),
    doneAt: integer('doneAt'),
    assignedUserId: integer('assignedUserId').references(() => users.id, { onDelete: 'set null' }),
    notes: text('notes'),
    createdAt: createdAt(),
  },
  (t) => [index('deadlines_room').on(t.roomId), index('deadlines_candidate').on(t.candidateId)],
);


/*
 * Housing. Location → property → unit (room) → bed. A unit's capacity is the number of its
 * beds that are not archived; it is never stored, so counts cannot disagree. Stays and
 * bookings are never deleted: a stay ends with `actualCheckOutDate`, a booking is cancelled.
 * A bed's status on a date is computed (features/housing/status.ts), never stored.
 */
export const housingLocations = sqliteTable(
  'housingLocations',
  {
    id: id(),
    roomId: roomId(),
    name: text('name').notNull(),
    managerUserId: integer('managerUserId').references(() => users.id, { onDelete: 'set null' }),
    notes: text('notes'),
    archivedAt: integer('archivedAt'),
    createdAt: createdAt(),
  },
  (t) => [index('housingLocations_room').on(t.roomId)],
);

export const housingProperties = sqliteTable(
  'housingProperties',
  {
    id: id(),
    roomId: roomId(),
    locationId: integer('locationId')
      .notNull()
      .references(() => housingLocations.id),
    name: text('name').notNull(),
    address: text('address'),
    ownership: text('ownership', { enum: HOUSING_OWNERSHIPS }).notNull(),
    siteContactName: text('siteContactName'),
    siteContactPhone: text('siteContactPhone'),
    rules: text('rules'),
    notes: text('notes'),
    archivedAt: integer('archivedAt'),
    createdAt: createdAt(),
  },
  (t) => [index('housingProperties_room').on(t.roomId)],
);

export const housingUnits = sqliteTable(
  'housingUnits',
  {
    id: id(),
    roomId: roomId(),
    propertyId: integer('propertyId')
      .notNull()
      .references(() => housingProperties.id),
    floor: text('floor'),
    number: text('number').notNull(),
    kind: text('kind', { enum: HOUSING_UNIT_KINDS }).notNull(),
    archivedAt: integer('archivedAt'),
    createdAt: createdAt(),
  },
  (t) => [index('housingUnits_room').on(t.roomId)],
);

export const housingBeds = sqliteTable(
  'housingBeds',
  {
    id: id(),
    roomId: roomId(),
    unitId: integer('unitId')
      .notNull()
      .references(() => housingUnits.id),
    number: text('number').notNull(),
    archivedAt: integer('archivedAt'),
    createdAt: createdAt(),
  },
  (t) => [index('housingBeds_room').on(t.roomId), index('housingBeds_unit').on(t.unitId)],
);

/** A bed closed for repair or otherwise unavailable; `toDate` is exclusive, null = until reopened. */
export const housingBlocks = sqliteTable(
  'housingBlocks',
  {
    id: id(),
    roomId: roomId(),
    bedId: integer('bedId')
      .notNull()
      .references(() => housingBeds.id),
    fromDate: text('fromDate').notNull(),
    toDate: text('toDate'),
    reason: text('reason').notNull(),
    createdByUserId: integer('createdByUserId').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('housingBlocks_room').on(t.roomId)],
);

export const housingLeases = sqliteTable(
  'housingLeases',
  {
    id: id(),
    roomId: roomId(),
    propertyId: integer('propertyId')
      .notNull()
      .references(() => housingProperties.id),
    /** for `lease_rooms`: the lease covers one unit */
    unitId: integer('unitId').references(() => housingUnits.id),
    landlordName: text('landlordName').notNull(),
    landlordContact: text('landlordContact'),
    startDate: text('startDate').notNull(),
    endDate: text('endDate'),
    /** days of notice before `endDate` the landlord must be told about termination */
    noticeDays: integer('noticeDays'),
    monthlyMinor: integer('monthlyMinor').notNull(),
    currency: currency('currency'),
    includes: text('includes'),
    fileName: text('fileName'),
    storedPath: text('storedPath'),
    mimeType: text('mimeType'),
    status: text('status', { enum: HOUSING_LEASE_STATUSES }).notNull().default('active'),
    notes: text('notes'),
    createdAt: createdAt(),
  },
  (t) => [index('housingLeases_room').on(t.roomId)],
);

export const housingCosts = sqliteTable(
  'housingCosts',
  {
    id: id(),
    roomId: roomId(),
    propertyId: integer('propertyId')
      .notNull()
      .references(() => housingProperties.id),
    period: text('period').notNull(),
    category: text('category', { enum: HOUSING_COST_CATEGORIES }).notNull(),
    amountMinor: integer('amountMinor').notNull(),
    currency: currency('currency'),
    notes: text('notes'),
    createdAt: createdAt(),
  },
  (t) => [index('housingCosts_room').on(t.roomId)],
);

/**
 * A person living on a bed. Occupies [checkInDate, actualCheckOutDate ?? plannedCheckOutDate ?? ∞);
 * check-out dates are exclusive (the day the bed is free again).
 */
export const housingStays = sqliteTable(
  'housingStays',
  {
    id: id(),
    roomId: roomId(),
    bedId: integer('bedId')
      .notNull()
      .references(() => housingBeds.id),
    candidateId: integer('candidateId')
      .notNull()
      .references(() => candidates.id),
    placementId: integer('placementId').references(() => placements.id),
    checkInDate: text('checkInDate').notNull(),
    plannedCheckOutDate: text('plannedCheckOutDate'),
    plannedCheckOutSource: text('plannedCheckOutSource', { enum: HOUSING_CHECKOUT_SOURCES }),
    actualCheckOutDate: text('actualCheckOutDate'),
    /** the stay this one continues after a move to another bed */
    movedFromStayId: integer('movedFromStayId'),
    comment: text('comment'),
    createdByUserId: integer('createdByUserId').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('housingStays_room').on(t.roomId),
    index('housingStays_bed').on(t.bedId),
    index('housingStays_candidate').on(t.candidateId),
  ],
);

/** Who pays for a stay and how much, from a date until the next row of the same stay. */
export const housingStayCharges = sqliteTable(
  'housingStayCharges',
  {
    id: id(),
    roomId: roomId(),
    stayId: integer('stayId')
      .notNull()
      .references(() => housingStays.id),
    fromDate: text('fromDate').notNull(),
    payer: text('payer', { enum: HOUSING_CHARGE_PAYERS }).notNull(),
    monthlyMinor: integer('monthlyMinor').notNull().default(0),
    currency: currency('currency'),
    createdAt: createdAt(),
  },
  (t) => [index('housingStayCharges_room').on(t.roomId), uniqueIndex('housingStayCharges_stay_from').on(t.stayId, t.fromDate)],
);

/** A bed held for a person from `fromDate` (to `toDate`, exclusive, or open-ended). */
export const housingBookings = sqliteTable(
  'housingBookings',
  {
    id: id(),
    roomId: roomId(),
    bedId: integer('bedId')
      .notNull()
      .references(() => housingBeds.id),
    candidateId: integer('candidateId').references(() => candidates.id),
    /** for a person who has no candidate card yet */
    guestName: text('guestName'),
    fromDate: text('fromDate').notNull(),
    toDate: text('toDate'),
    status: text('status', { enum: HOUSING_BOOKING_STATUSES }).notNull().default('active'),
    stayId: integer('stayId').references(() => housingStays.id),
    cancelReason: text('cancelReason'),
    createdByUserId: integer('createdByUserId').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('housingBookings_room').on(t.roomId), index('housingBookings_bed').on(t.bedId)],
);

/** Things that happened and someone should hear about (the in-app feed). */
export const housingEvents = sqliteTable(
  'housingEvents',
  {
    id: id(),
    roomId: roomId(),
    type: text('type', { enum: HOUSING_EVENT_TYPES }).notNull(),
    /** the location's manager at the time; null when the location has none */
    userId: integer('userId').references(() => users.id, { onDelete: 'set null' }),
    stayId: integer('stayId').references(() => housingStays.id),
    /** the date the event is about (e.g. the new planned check-out) */
    date: text('date'),
    at: integer('at').notNull(),
    readAt: integer('readAt'),
  },
  (t) => [index('housingEvents_room').on(t.roomId)],
);

/** Change log of housing records (who changed what and when). */
export const auditLog = sqliteTable(
  'auditLog',
  {
    id: id(),
    roomId: roomId(),
    userId: integer('userId').references(() => users.id, { onDelete: 'set null' }),
    at: integer('at').notNull(),
    entity: text('entity').notNull(),
    entityId: integer('entityId').notNull(),
    action: text('action').notNull(),
    /** JSON with the changed fields */
    data: text('data'),
  },
  (t) => [index('auditLog_room').on(t.roomId), index('auditLog_entity').on(t.entity, t.entityId)],
);

/*
 * Search (docs/Поиск.md). A room says what it is looking for (requests with conditions),
 * adverts are brought in (items), and the program sorts them in two paid steps: a quick
 * screen of an advert against all live requests, then a detailed review of the advert
 * against each request it may suit (matches). People rate the findings, and the ratings
 * go back into the review as examples. Off for a room unless the host turns it on.
 */

/** A request's text sorted out: what the model is told to look for. Free text; empty when not said. */
export type SearchBrief = {
  /** what is sought, in a phrase */
  looking: string;
  /** whose adverts are wanted: the one who offers it or the one who seeks it */
  author: string;
  geography: string;
  languages: string;
  /** what to pull out of an advert: price, district, phone... */
  extract: string[];
};

/** What the review found about one condition, with the condition's wording at that moment. */
export type SearchAnswer = {
  conditionId: number;
  kind: SearchConditionKind;
  text: string;
  answer: SearchAnswerValue;
  /** the advert's own words the answer rests on; null when there are none */
  quote: string | null;
  /** an exclude said to hold, without words for it in the advert */
  doubt?: true;
};

/** Something pulled out of an advert: `key` is what was asked for (price, district...). */
export type SearchFact = { key: string; value: string };

export type SearchContact = { type: SearchContactType; value: string };

export const searchRequests = sqliteTable(
  'searchRequests',
  {
    id: id(),
    roomId: roomId(),
    kind: text('kind', { enum: SEARCH_REQUEST_KINDS }).notNull(),
    title: text('title').notNull(),
    /** what the employee typed, in their own words */
    text: text('text').notNull(),
    brief: text('brief', { mode: 'json' }).$type<SearchBrief>().notNull(),
    /** the language the explanations are written in */
    language: text('language', { enum: LOCALES }).notNull().default('ru'),
    /** a request for candidates may serve a vacancy; the vacancy can go, the request stays */
    vacancyId: integer('vacancyId').references(() => vacancies.id, { onDelete: 'set null' }),
    state: text('state', { enum: SEARCH_REQUEST_STATES }).notNull().default('active'),
    /** grows when the conditions or the brief change; a match remembers the version it was reviewed under */
    version: integer('version').notNull().default(1),
    createdByUserId: integer('createdByUserId').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: integer('updatedAt').notNull(),
  },
  (t) => [index('searchRequests_room').on(t.roomId, t.state)],
);

/** One condition of a request. A live request has at least one active `must`. */
export const searchConditions = sqliteTable(
  'searchConditions',
  {
    id: id(),
    roomId: roomId(),
    requestId: integer('requestId')
      .notNull()
      .references(() => searchRequests.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: SEARCH_CONDITION_KINDS }).notNull(),
    text: text('text').notNull(),
    origin: text('origin', { enum: SEARCH_CONDITION_ORIGINS }).notNull().default('user'),
    state: text('state', { enum: SEARCH_CONDITION_STATES }).notNull().default('active'),
    /** order on the screen */
    position: integer('position').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index('searchConditions_request').on(t.requestId)],
);

/** A place adverts come from: a group, a channel, a site; for pasted text, whatever the employee called it. */
export const searchSources = sqliteTable(
  'searchSources',
  {
    id: id(),
    roomId: roomId(),
    kind: text('kind', { enum: SEARCH_SOURCE_KINDS }).notNull(),
    /** the place's own id on its platform; for pasted text, a key made from the title */
    externalId: text('externalId').notNull(),
    title: text('title').notNull(),
    url: text('url'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('searchSources_place').on(t.roomId, t.kind, t.externalId)],
);

/**
 * An advert as it came in. The same text is kept once when it is the same advert: the contacts in
 * it tell, or, when it has none, its author (`isRepeat` in features/search/ingest.ts). A repeat is
 * a row without text that points at the first one (`sameAsId`). Lives 14 days, longer only while
 * a finding needs it.
 */
export const searchItems = sqliteTable(
  'searchItems',
  {
    id: id(),
    roomId: roomId(),
    sourceId: integer('sourceId')
      .notNull()
      .references(() => searchSources.id, { onDelete: 'cascade' }),
    /** the advert's own id in its source; pasted text has none, so each paste gets a random one */
    externalId: text('externalId').notNull(),
    authorName: text('authorName'),
    /** who wrote it, as `<source kind>:<id or name>`; null when unknown, and null never equals null */
    authorKey: text('authorKey'),
    /** null on a repeat: the text is the first one's */
    text: text('text'),
    /** the text in lower case for the word search: SQLite's own lower() and LIKE fold Latin letters only */
    folded: text('folded'),
    url: text('url'),
    /** when it was published, if the source says */
    postedAt: integer('postedAt'),
    receivedAt: integer('receivedAt').notNull(),
    /** fingerprint of the text without phones and links */
    textHash: text('textHash').notNull(),
    /** fingerprint of the phones and links in the text; null when it has none */
    contactsHash: text('contactsHash'),
    /** set on a repeat: the first advert, the one it repeats */
    sameAsId: integer('sameAsId').references((): AnySQLiteColumn => searchItems.id, { onDelete: 'cascade' }),
    /** the same text also came as another advert: from somebody else, or with other contacts */
    similar: integer('similar', { mode: 'boolean' }).notNull().default(false),
    /** the quick screen's queue */
    screenState: text('screenState', { enum: SEARCH_QUEUE_STATES }).notNull().default('waiting'),
    /** who holds the row while it is `taken`, and until when; a claim past its time is free again */
    claimToken: text('claimToken'),
    claimUntil: integer('claimUntil'),
    attempts: integer('attempts').notNull().default(0),
    /** ids of the requests the quick screen has already shown this advert to */
    seenBy: text('seenBy', { mode: 'json' })
      .$type<number[]>()
      .notNull()
      .$defaultFn(() => []),
    /** past this moment it is not shown, and is deleted once no finding holds it */
    expiresAt: integer('expiresAt').notNull(),
  },
  (t) => [
    uniqueIndex('searchItems_external').on(t.sourceId, t.externalId),
    index('searchItems_queue').on(t.roomId, t.screenState),
    index('searchItems_text').on(t.roomId, t.textHash),
    index('searchItems_sameAs').on(t.sameAsId),
    index('searchItems_expires').on(t.expiresAt),
  ],
);

/**
 * An advert against a request: first a row in the detailed review's queue, then its result.
 * A finding is a match the program called `fits` or `maybe`, or one a person has rated.
 */
export const searchMatches = sqliteTable(
  'searchMatches',
  {
    id: id(),
    roomId: roomId(),
    requestId: integer('requestId')
      .notNull()
      .references(() => searchRequests.id, { onDelete: 'cascade' }),
    itemId: integer('itemId')
      .notNull()
      .references(() => searchItems.id, { onDelete: 'cascade' }),
    reason: text('reason', { enum: SEARCH_MATCH_REASONS }).notNull(),
    /** the detailed review's queue; claims work as in `searchItems` */
    state: text('state', { enum: SEARCH_QUEUE_STATES }).notNull().default('waiting'),
    claimToken: text('claimToken'),
    claimUntil: integer('claimUntil'),
    attempts: integer('attempts').notNull().default(0),
    /** the request's version the review was made under */
    requestVersion: integer('requestVersion'),
    /** null until reviewed */
    verdict: text('verdict', { enum: SEARCH_VERDICTS }),
    /** 0..115: up to 100 for the conditions, up to 15 for likeness to good ones; only orders the findings, never the verdict */
    score: integer('score'),
    explanation: text('explanation'),
    toClarify: text('toClarify'),
    answers: text('answers', { mode: 'json' }).$type<SearchAnswer[]>(),
    facts: text('facts', { mode: 'json' }).$type<SearchFact[]>(),
    contacts: text('contacts', { mode: 'json' }).$type<SearchContact[]>(),
    rating: text('rating', { enum: SEARCH_RATINGS }).notNull().default('none'),
    ratingReason: text('ratingReason'),
    ratedByUserId: integer('ratedByUserId').references(() => users.id, { onDelete: 'set null' }),
    ratedAt: integer('ratedAt'),
    /** put out of sight by a person; says nothing about quality and keeps the rating */
    hidden: integer('hidden', { mode: 'boolean' }).notNull().default(false),
    /** the candidate made from this finding */
    candidateId: integer('candidateId').references(() => candidates.id, { onDelete: 'set null' }),
    movedAt: integer('movedAt'),
    createdAt: createdAt(),
    reviewedAt: integer('reviewedAt'),
    /** null: kept for as long as the request lives (a rated match) */
    expiresAt: integer('expiresAt'),
  },
  (t) => [
    uniqueIndex('searchMatches_pair').on(t.requestId, t.itemId),
    index('searchMatches_item').on(t.itemId),
    index('searchMatches_queue').on(t.roomId, t.state),
    index('searchMatches_candidate').on(t.candidateId),
  ],
);

/**
 * Every paid call to the model, one row per attempt. The most the call can cost is set
 * aside before it (`reserved`) and replaced with what it did cost after it (`done`); a
 * reservation whose call may have been charged stays and counts as spent. This is the
 * room's bill: it outlives requests and "wipe everything collected".
 */
export const searchUsage = sqliteTable(
  'searchUsage',
  {
    id: id(),
    roomId: roomId(),
    /** `YYYY-MM`, UTC: the limit is monthly */
    month: text('month').notNull(),
    /** `YYYY-MM-DD`, UTC */
    day: text('day').notNull(),
    step: text('step', { enum: SEARCH_USAGE_STEPS }).notNull(),
    requestId: integer('requestId').references(() => searchRequests.id, { onDelete: 'set null' }),
    model: text('model').notNull(),
    state: text('state', { enum: SEARCH_USAGE_STATES }).notNull(),
    /** millionths of a US dollar */
    costMicroUsd: integer('costMicroUsd').notNull(),
    /** tokens read (cached ones included) and written */
    inputTokens: integer('inputTokens').notNull().default(0),
    outputTokens: integer('outputTokens').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index('searchUsage_month').on(t.roomId, t.month), index('searchUsage_request').on(t.requestId)],
);

/** Daily counts per source. Counts outlive the adverts they count. Days are UTC. */
export const searchDailySources = sqliteTable(
  'searchDailySources',
  {
    roomId: roomId(),
    day: text('day').notNull(),
    sourceId: integer('sourceId')
      .notNull()
      .references(() => searchSources.id, { onDelete: 'cascade' }),
    /** everything that came in */
    received: integer('received').notNull().default(0),
    /** of those, repeats of an advert already here */
    repeats: integer('repeats').notNull().default(0),
    /** of those, thrown away before any model saw them: empty, too short, too old */
    dropped: integer('dropped').notNull().default(0),
    /** the quick screen found no request they could suit */
    screenedOut: integer('screenedOut').notNull().default(0),
    /** deleted by age before they were sorted */
    expired: integer('expired').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.roomId, t.day, t.sourceId] }), index('searchDailySources_source').on(t.sourceId)],
);

/** Daily counts per source and request: how the detailed reviews ended. */
export const searchDailyRequests = sqliteTable(
  'searchDailyRequests',
  {
    roomId: roomId(),
    day: text('day').notNull(),
    sourceId: integer('sourceId')
      .notNull()
      .references(() => searchSources.id, { onDelete: 'cascade' }),
    requestId: integer('requestId')
      .notNull()
      .references(() => searchRequests.id, { onDelete: 'cascade' }),
    reviewed: integer('reviewed').notNull().default(0),
    fits: integer('fits').notNull().default(0),
    maybe: integer('maybe').notNull().default(0),
    no: integer('no').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.roomId, t.day, t.sourceId, t.requestId] }),
    index('searchDailyRequests_source').on(t.sourceId),
    index('searchDailyRequests_request').on(t.requestId),
  ],
);

/**
 * How long pages took to open in the browser, for the host's speed screen. Not room data:
 * no names, no record ids, only the page pattern. Older than 30 days is dropped.
 */
export const pageTimings = sqliteTable(
  'pageTimings',
  {
    id: id(),
    /** when it was measured (ms) */
    at: integer('at').notNull(),
    /** the page with numbers replaced, e.g. /candidates/[id] or /reports?tab=sales */
    route: text('route').notNull(),
    kind: text('kind', { enum: PAGE_TIMING_KINDS }).notNull(),
    /** how long it took, ms */
    ms: integer('ms').notNull(),
  },
  (t) => [index('pageTimings_at').on(t.at)],
);

/**
 * Wrong passwords at sign-in, counted so that a password cannot be found by trying. Not room
 * data. Nothing typed is kept as it was (people type their password into the login field),
 * and the address is not kept either: only fingerprints. A login has one record per address
 * it was tried from and one for all addresses together. Records that no longer count are
 * dropped at the next attempt to sign in.
 */
export const loginAttempts = sqliteTable(
  'loginAttempts',
  {
    /** sha256 of the login as it is compared (trimmed, lower case), whether or not anybody has it */
    login: text('login').notNull(),
    /** sha256 of the login together with the address; '' is the record of all addresses together */
    source: text('source').notNull(),
    /** how many passwords were tried in this count (a right one ends the count: the record goes) */
    failures: integer('failures').notNull(),
    /** when the count began (ms); of a closed record, when it closed */
    since: integer('since').notNull(),
    /** sign-in is closed until this moment (ms); null while it is open */
    lockedUntil: integer('lockedUntil'),
  },
  (t) => [primaryKey({ columns: [t.login, t.source] }), index('loginAttempts_since').on(t.since)],
);
