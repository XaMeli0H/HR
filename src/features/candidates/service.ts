import { and, asc, desc, eq, inArray, isNull, max, ne, notInArray, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db';
import {
  candidates,
  documents,
  expenses,
  housingBookings,
  vacancyCandidates,
  housingStays,
  placements,
  reimbursements,
  stageHistory,
  candidateContacts,
  users,
  vacancies,
  type CANDIDATE_STATUSES,
  type CandidateStatusFilter,
} from '@/db/schema';
import { audit } from '@/features/housing/service';
import { ACTIVE_PLACEMENT_STATUSES } from '@/features/placements/service';
import { assertRoomUser } from '@/features/settings/service';
import { AppError } from '@/lib/action';
import { dayOf, today } from '@/lib/dates';
import { MAIN_COUNTRIES, OTHER } from './profile';
import { daysOnStage } from './tracker';
import { PAGE_SIZE, paginate, type Paginated } from '@/lib/paginate';
import type { Currency } from '@/lib/money';
import type { Stage } from '@/lib/stages';
import type { RejectionReason, VacancyCandidateStage } from '@/db/enums';

export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number];
export type Candidate = typeof candidates.$inferSelect;
/** A candidate plus when it entered its current stage (ms). */
export type CandidateListItem = Candidate & { stageSince: number };

const OPTIONAL_FIELDS = [
  'birthDate',
  'phone',
  'email',
  'messenger',
  'passportNumber',
  'passportExpiry',
  'source',
  'profession',
  'languages',
  'languageCodes',
  'notes',
  'experience',
] as const;

export type CandidateInput = {
  firstName: string;
  lastName: string;
  country: string;
  responsibleUserId?: number | null;
  /** the recruiter who found the candidate */
  attractedByUserId?: number | null;
  desiredSalaryMinor?: number | null;
  /** stored only together with an amount */
  desiredSalaryCurrency?: Currency | null;
} & { [K in (typeof OPTIONAL_FIELDS)[number]]?: string | null };

/** Codes are upper case; the typed name of another country stays as written. */
const normalCountry = (value: string) => (/^[a-z]{2}$/i.test(value.trim()) ? value.trim().toUpperCase() : value.trim());

/** Trims the text fields; empty optional fields become null. */
function toRow(input: CandidateInput) {
  const row = {
    firstName: input.firstName.trim(),
    lastName: input.lastName.trim(),
    country: normalCountry(input.country),
    responsibleUserId: input.responsibleUserId ?? null,
    attractedByUserId: input.attractedByUserId ?? null,
    desiredSalaryMinor: input.desiredSalaryMinor ?? null,
    desiredSalaryCurrency: input.desiredSalaryMinor == null ? null : (input.desiredSalaryCurrency ?? 'MDL'),
  } as Pick<
    Candidate,
    | 'firstName'
    | 'lastName'
    | 'country'
    | 'responsibleUserId'
    | 'attractedByUserId'
    | 'desiredSalaryMinor'
    | 'desiredSalaryCurrency'
    | (typeof OPTIONAL_FIELDS)[number]
  >;
  for (const field of OPTIONAL_FIELDS) row[field] = input[field]?.trim() || null;
  return row;
}

function notFound(): never {
  throw new AppError('candidates.errors.notFound');
}

/** The people named must be employees of this room or hosts. */
async function checkResponsible(db: Db, input: CandidateInput): Promise<void> {
  if (input.responsibleUserId != null) await assertRoomUser(db, input.responsibleUserId);
  if (input.attractedByUserId != null) await assertRoomUser(db, input.attractedByUserId, 'attractedByUserId');
}

/**
 * Creates the candidate on the first stage. With `vacancyId` (checked by the caller) the
 * candidate joins that vacancy's selection in the same transaction: both or nothing.
 */
export async function createCandidate(db: Db, input: CandidateInput, userId: number, vacancyId?: number): Promise<Candidate> {
  await checkResponsible(db, input);
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const now = Date.now();
    const [candidate] = await tx
      .insert(candidates)
      .values({ ...toRow(input), roomId, stage: 'search', status: 'active', createdAt: now, updatedAt: now })
      .returning();
    await tx
      .insert(stageHistory)
      .values({ roomId, candidateId: candidate.id, fromStage: null, toStage: 'search', at: now, userId });
    if (vacancyId != null) {
      await tx.insert(vacancyCandidates).values({ roomId, vacancyId, candidateId: candidate.id, addedByUserId: userId });
      await audit(tx, roomId, userId, 'vacancy', vacancyId, 'candidate_added', { candidateId: candidate.id });
    }
    return candidate;
  });
}

/** Updates the profile fields; stage and status change only through changeStage / setStatus. */
export async function updateCandidate(db: Db, id: number, input: CandidateInput): Promise<Candidate> {
  await checkResponsible(db, input);
  const row: Partial<ReturnType<typeof toRow>> = toRow(input);
  // No longer on the form: what was written there before stays.
  for (const field of ['profession', 'languages'] as const) if (input[field] === undefined) delete row[field];
  const [candidate] = await db
    .update(candidates)
    .set({ ...row, updatedAt: Date.now() })
    .where(and(eq(candidates.id, id), eq(candidates.roomId, db.roomId)))
    .returning();
  return candidate ?? notFound();
}

export async function getCandidate(db: Db, id: number): Promise<Candidate | null> {
  const [candidate] = await db
    .select()
    .from(candidates)
    .where(and(eq(candidates.id, id), eq(candidates.roomId, db.roomId)));
  return candidate ?? null;
}

export type CandidateSort = 'days' | 'days_asc';

export type CandidateFilter = {
  q?: string;
  stage?: Stage;
  status?: CandidateStatus;
  /** a country code, or `other` = none of the main countries */
  country?: string;
  /** `local` = Moldova, `foreign` = any other country */
  direction?: 'local' | 'foreign';
  /** proposed to a vacancy and `waiting` for the employer (sent / interview) or `ready` (approved) */
  pipeline?: 'waiting' | 'ready';
  /** a user id, or `none` for candidates without a responsible person */
  responsible?: number | 'none';
  /** who found the candidate: a user id, or `none` */
  attracted?: number | 'none';
  /** candidates proposed for this vacancy (any stage) */
  vacancy?: number;
  /** candidates proposed for a vacancy of this employer, or placed with it */
  employer?: number;
  /** `YYYY-MM-DD`, inclusive, by the day the candidate was added (app time zone) */
  addedFrom?: string;
  addedTo?: string;
  /** absent = newest added first; `days` = longest on the current stage first */
  sort?: CandidateSort;
  /** only active candidates who have been on their stage for more than this many days */
  stuckDays?: number;
  /** only these candidates (an empty list matches nobody) */
  ids?: number[];
  /** the moment «days on stage» is counted to (defaults to the clock) */
  now?: number;
};

/** Name and passport (case-insensitive); a query with 3+ digits also matches inside the phone number. */
function matches(candidate: Candidate, q: string): boolean {
  const { firstName, lastName, passportNumber, phone } = candidate;
  const text = [`${firstName} ${lastName}`, `${lastName} ${firstName}`, passportNumber ?? ''].join('\n');
  if (text.toLocaleLowerCase().includes(q)) return true;
  const digits = q.replace(/\D/g, '');
  return digits.length >= 3 && (phone ?? '').replace(/\D/g, '').includes(digits);
}

/**
 * Latest stage-history entry per candidate, as a subquery to left-join. A grouped
 * join rather than a correlated subquery: in a single-table select drizzle drops
 * table qualifiers inside `sql`, which would uncorrelate it. The stage-since value is
 * `coalesce(lastStageChange.at, candidates.createdAt)`.
 */
export function lastStageChange(db: Db) {
  return db
    .select({ candidateId: stageHistory.candidateId, at: max(stageHistory.at).as('lastAt') })
    .from(stageHistory)
    .where(eq(stageHistory.roomId, db.roomId))
    .groupBy(stageHistory.candidateId)
    .as('lastChange');
}

/**
 * Newest first. `q` matches first name, last name and passport number,
 * case-insensitively for any alphabet. SQLite's LOWER/LIKE fold only ASCII,
 * so the text search runs in JS after the SQL filters.
 */
export async function listCandidates(db: Db, filter: CandidateFilter = {}): Promise<CandidateListItem[]> {
  const conditions: SQL[] = [eq(candidates.roomId, db.roomId)];
  if (filter.stage) conditions.push(eq(candidates.stage, filter.stage));
  if (filter.status) conditions.push(eq(candidates.status, filter.status));
  if (filter.country === OTHER) conditions.push(notInArray(candidates.country, [...MAIN_COUNTRIES]));
  else if (filter.country) conditions.push(eq(candidates.country, filter.country.toUpperCase()));
  if (filter.direction === 'local') conditions.push(eq(candidates.country, 'MD'));
  if (filter.direction === 'foreign') conditions.push(ne(candidates.country, 'MD'));
  if (filter.pipeline) {
    const stages: VacancyCandidateStage[] = filter.pipeline === 'waiting' ? ['sent_to_client', 'interview'] : ['approved'];
    conditions.push(
      inArray(
        candidates.id,
        db
          .select({ id: vacancyCandidates.candidateId })
          .from(vacancyCandidates)
          .where(and(eq(vacancyCandidates.roomId, db.roomId), inArray(vacancyCandidates.stage, stages))),
      ),
    );
  }
  if (filter.ids) conditions.push(filter.ids.length ? inArray(candidates.id, filter.ids) : sql`0`);

  if (filter.responsible === 'none') conditions.push(isNull(candidates.responsibleUserId));
  else if (filter.responsible) conditions.push(eq(candidates.responsibleUserId, filter.responsible));
  if (filter.attracted === 'none') conditions.push(isNull(candidates.attractedByUserId));
  else if (filter.attracted) conditions.push(eq(candidates.attractedByUserId, filter.attracted));
  const roomId = db.roomId;
  if (filter.vacancy) {
    conditions.push(
      inArray(
        candidates.id,
        db
          .select({ id: vacancyCandidates.candidateId })
          .from(vacancyCandidates)
          .where(and(eq(vacancyCandidates.roomId, roomId), eq(vacancyCandidates.vacancyId, filter.vacancy))),
      ),
    );
  }
  if (filter.employer) {
    const employerVacancies = db
      .select({ id: vacancies.id })
      .from(vacancies)
      .where(and(eq(vacancies.roomId, roomId), eq(vacancies.employerId, filter.employer)));
    conditions.push(
      or(
        inArray(
          candidates.id,
          db
            .select({ id: vacancyCandidates.candidateId })
            .from(vacancyCandidates)
            .where(and(eq(vacancyCandidates.roomId, roomId), inArray(vacancyCandidates.vacancyId, employerVacancies))),
        ),
        inArray(
          candidates.id,
          db
            .select({ id: placements.candidateId })
            .from(placements)
            .where(and(eq(placements.roomId, roomId), inArray(placements.vacancyId, employerVacancies))),
        ),
      )!,
    );
  }

  const lastChange = lastStageChange(db);

  const rows = await db
    .select({
      candidate: candidates,
      stageSince: sql<number>`coalesce(${lastChange.at}, ${candidates.createdAt})`,
    })
    .from(candidates)
    .leftJoin(lastChange, eq(lastChange.candidateId, candidates.id))
    .where(and(...conditions))
    .orderBy(desc(candidates.createdAt), desc(candidates.id));

  const q = filter.q?.trim().toLocaleLowerCase();
  const { addedFrom, addedTo, stuckDays, sort } = filter;
  const now = filter.now ?? Date.now();
  const list = rows
    .filter((row) => !q || matches(row.candidate, q))
    // Day bounds are compared as app-time-zone dates, so DST days need no special care.
    .filter((row) => {
      if (!addedFrom && !addedTo) return true;
      const day = dayOf(row.candidate.createdAt);
      return (!addedFrom || day >= addedFrom) && (!addedTo || day <= addedTo);
    })
    .map((row) => ({ ...row.candidate, stageSince: Number(row.stageSince) }))
    .filter((c) => stuckDays === undefined || (c.status === 'active' && daysOnStage(c.stageSince, now) > stuckDays));
  // Array.sort is stable: equal days keep the newest-added-first order.
  if (sort === 'days') list.sort((a, b) => a.stageSince - b.stageSince);
  else if (sort === 'days_asc') list.sort((a, b) => b.stageSince - a.stageSince);
  return list;
}

export type CandidatePageFilter = Omit<CandidateFilter, 'status'> & {
  /** Default `active`: inactive people are hidden unless asked for. */
  status?: CandidateStatusFilter;
  /** 1-based; clamped to the valid range. */
  page?: number;
};

export type CandidatePage = Paginated<CandidateListItem> & {
  /** Rows that match every other filter but are hidden by the status choice. */
  hidden: number;
};

/**
 * The candidates list page: `listCandidates` with the status defaulting to
 * `active`, plus how many people the status choice hides. One query; the
 * status is applied in JS after the text search so both numbers come from it.
 */
export async function listCandidatesPage(
  db: Db,
  filter: CandidatePageFilter,
  pageSize = PAGE_SIZE,
): Promise<CandidatePage> {
  const { status = 'active', page = 1, ...rest } = filter;
  const all = await listCandidates(db, rest);
  const rows = status === 'all' ? all : all.filter((c) => c.status === status);
  return { ...paginate(rows, page, pageSize), hidden: all.length - rows.length };
}

export type CandidateOption = { id: number; name: string };

/** Choices of a candidate picker: active candidates only, by name. */
export async function listCandidateOptions(db: Db): Promise<CandidateOption[]> {
  const rows = await db
    .select({ id: candidates.id, firstName: candidates.firstName, lastName: candidates.lastName })
    .from(candidates)
    .where(and(eq(candidates.roomId, db.roomId), eq(candidates.status, 'active')));
  return rows
    .map((r) => ({ id: r.id, name: `${r.firstName} ${r.lastName}` }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru') || a.id - b.id);
}

export type StageChange = { candidateId: number; toStage: Stage; comment?: string | null };

/** Stages that need an agreed or working placement (a linked vacancy). */
const PLACEMENT_STAGES: readonly Stage[] = ['working', 'commission'];

/**
 * Moves an active candidate to any other stage (forward or back) and records
 * it in the history. Inactive (archived / rejected / withdrawn) candidates must be reactivated first.
 * `working` and `commission` need an agreed or working placement; entering
 * either marks that placement working and sets an empty start date to today.
 */
export async function changeStage(db: Db, change: StageChange, userId: number): Promise<Candidate> {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(candidates)
      .where(and(eq(candidates.id, change.candidateId), eq(candidates.roomId, roomId)));
    if (!current) notFound();
    if (current.status !== 'active') throw new AppError('candidates.errors.notActive');
    if (current.stage === change.toStage) throw new AppError('candidates.errors.sameStage');

    if (PLACEMENT_STAGES.includes(change.toStage)) {
      const [placement] = await tx
        .select()
        .from(placements)
        .where(
          and(
            eq(placements.roomId, roomId),
            eq(placements.candidateId, current.id),
            inArray(placements.status, ACTIVE_PLACEMENT_STATUSES),
          ),
        )
        .limit(1);
      if (!placement) throw new AppError('placements.errors.noActivePlacement');
      if (placement.status === 'agreed' || !placement.startDate) {
        await tx
          .update(placements)
          .set({ status: 'working', startDate: placement.startDate ?? today() })
          .where(and(eq(placements.id, placement.id), eq(placements.roomId, roomId)));
      }
    }

    const now = Date.now();
    const [candidate] = await tx
      .update(candidates)
      .set({ stage: change.toStage, updatedAt: now })
      .where(and(eq(candidates.id, current.id), eq(candidates.roomId, roomId)))
      .returning();
    await tx.insert(stageHistory).values({
      roomId,
      candidateId: current.id,
      fromStage: current.stage,
      toStage: change.toStage,
      at: now,
      userId,
      comment: change.comment?.trim() || null,
    });
    return candidate;
  });
}

/**
 * Sets active / archived / rejected / withdrawn. Any inactive status for someone who is
 * working is refused: the placement must be ended first (otherwise commission
 * would keep accruing for a person who is gone). An agreed placement does not block it.
 */
/** `rejection` is stored on `rejected` and cleared otherwise; the action demands a reason, the service stays lenient (seed, tests). */
export async function setStatus(
  db: Db,
  id: number,
  status: CandidateStatus,
  rejection: { reason?: RejectionReason | null; comment?: string | null } = {},
): Promise<Candidate> {
  if (status !== 'active') {
    const [working] = await db
      .select({ id: placements.id })
      .from(placements)
      .where(and(eq(placements.roomId, db.roomId), eq(placements.candidateId, id), eq(placements.status, 'working')))
      .limit(1);
    if (working) throw new AppError('candidates.errors.hasWorkingPlacement');
  }
  const [candidate] = await db
    .update(candidates)
    .set({
      status,
      rejectionReason: status === 'rejected' ? (rejection.reason ?? null) : null,
      rejectionComment: status === 'rejected' ? rejection.comment?.trim() || null : null,
      updatedAt: Date.now(),
    })
    .where(and(eq(candidates.id, id), eq(candidates.roomId, db.roomId)))
    .returning();
  return candidate ?? notFound();
}

export type StageHistoryItem = typeof stageHistory.$inferSelect & { userName: string };

/** Oldest first. */
export async function listStageHistory(db: Db, candidateId: number): Promise<StageHistoryItem[]> {
  const rows = await db
    .select({ entry: stageHistory, userName: users.name })
    .from(stageHistory)
    .innerJoin(users, eq(users.id, stageHistory.userId))
    .where(and(eq(stageHistory.roomId, db.roomId), eq(stageHistory.candidateId, candidateId)))
    .orderBy(asc(stageHistory.at), asc(stageHistory.id));
  return rows.map((row) => ({ ...row.entry, userName: row.userName }));
}

/**
 * Deletes a candidate with its stage history, deadlines and places on vacancies. Refuses when money
 * or documents are attached: those must not disappear silently.
 */
export async function deleteCandidate(db: Db, id: number): Promise<void> {
  const roomId = db.roomId;
  await db.transaction(async (tx) => {
    const [candidate] = await tx
      .select({ id: candidates.id })
      .from(candidates)
      .where(and(eq(candidates.id, id), eq(candidates.roomId, roomId)));
    if (!candidate) notFound();
    for (const table of [expenses, documents, placements, reimbursements, housingStays, housingBookings]) {
      const [row] = await tx
        .select({ id: table.id })
        .from(table)
        .where(and(eq(table.roomId, roomId), eq(table.candidateId, id)))
        .limit(1);
      if (row) throw new AppError('candidates.errors.hasRecords');
    }
    // Being considered for a vacancy does not block: the vacancy's history keeps the record.
    await tx.delete(vacancyCandidates).where(and(eq(vacancyCandidates.roomId, roomId), eq(vacancyCandidates.candidateId, id)));
    await tx.delete(candidateContacts).where(and(eq(candidateContacts.roomId, roomId), eq(candidateContacts.candidateId, id)));
    await tx.delete(candidates).where(and(eq(candidates.id, id), eq(candidates.roomId, roomId)));
  });
}
