import { and, asc, desc, eq, inArray, max, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db';
import {
  candidates,
  documents,
  expenses,
  placements,
  reimbursements,
  stageHistory,
  users,
  type CANDIDATE_STATUSES,
  type CandidateStatusFilter,
} from '@/db/schema';
import { ACTIVE_PLACEMENT_STATUSES } from '@/features/placements/service';
import { AppError } from '@/lib/action';
import { today } from '@/lib/dates';
import { PAGE_SIZE, paginate, type Paginated } from '@/lib/paginate';
import { STAGES, type Stage } from '@/lib/stages';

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
  'notes',
] as const;

export type CandidateInput = {
  firstName: string;
  lastName: string;
  country: string;
  responsibleUserId?: number | null;
} & { [K in (typeof OPTIONAL_FIELDS)[number]]?: string | null };

/** Trims the text fields; empty optional fields become null. */
function toRow(input: CandidateInput) {
  const row = {
    firstName: input.firstName.trim(),
    lastName: input.lastName.trim(),
    country: input.country.trim().toUpperCase(),
    responsibleUserId: input.responsibleUserId ?? null,
  } as Pick<Candidate, 'firstName' | 'lastName' | 'country' | 'responsibleUserId' | (typeof OPTIONAL_FIELDS)[number]>;
  for (const field of OPTIONAL_FIELDS) row[field] = input[field]?.trim() || null;
  return row;
}

function notFound(): never {
  throw new AppError('candidates.errors.notFound');
}

export async function createCandidate(db: Db, input: CandidateInput, userId: number): Promise<Candidate> {
  return db.transaction(async (tx) => {
    const now = Date.now();
    const [candidate] = await tx
      .insert(candidates)
      .values({ ...toRow(input), stage: 'search', status: 'active', createdAt: now, updatedAt: now })
      .returning();
    await tx.insert(stageHistory).values({ candidateId: candidate.id, fromStage: null, toStage: 'search', at: now, userId });
    return candidate;
  });
}

/** Updates the profile fields; stage and status change only through changeStage / setStatus. */
export async function updateCandidate(db: Db, id: number, input: CandidateInput): Promise<Candidate> {
  const [candidate] = await db
    .update(candidates)
    .set({ ...toRow(input), updatedAt: Date.now() })
    .where(eq(candidates.id, id))
    .returning();
  return candidate ?? notFound();
}

export async function getCandidate(db: Db, id: number): Promise<Candidate | null> {
  const [candidate] = await db.select().from(candidates).where(eq(candidates.id, id));
  return candidate ?? null;
}

export type CandidateFilter = { q?: string; stage?: Stage; status?: CandidateStatus; country?: string };

function matches(candidate: Candidate, q: string): boolean {
  const { firstName, lastName, passportNumber } = candidate;
  const text = [`${firstName} ${lastName}`, `${lastName} ${firstName}`, passportNumber ?? ''].join('\n');
  return text.toLocaleLowerCase().includes(q);
}

/**
 * Newest first. `q` matches first name, last name and passport number,
 * case-insensitively for any alphabet. SQLite's LOWER/LIKE fold only ASCII,
 * so the text search runs in JS after the SQL filters.
 */
export async function listCandidates(db: Db, filter: CandidateFilter = {}): Promise<CandidateListItem[]> {
  const conditions: SQL[] = [];
  if (filter.stage) conditions.push(eq(candidates.stage, filter.stage));
  if (filter.status) conditions.push(eq(candidates.status, filter.status));
  if (filter.country) conditions.push(eq(candidates.country, filter.country.toUpperCase()));

  // A grouped join rather than a correlated subquery: in a single-table select
  // drizzle drops table qualifiers inside `sql`, which would uncorrelate it.
  const lastChange = db
    .select({ candidateId: stageHistory.candidateId, at: max(stageHistory.at).as('lastAt') })
    .from(stageHistory)
    .groupBy(stageHistory.candidateId)
    .as('lastChange');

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
  return rows
    .filter((row) => !q || matches(row.candidate, q))
    .map((row) => ({ ...row.candidate, stageSince: Number(row.stageSince) }));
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

export type FunnelColumn = { stage: Stage; total: number; items: CandidateListItem[] };

/** Cards per funnel column; a fuller column links to the candidates list of that stage. */
export const FUNNEL_COLUMN_LIMIT = 50;

/**
 * The funnel board: active candidates only, one column per stage, longest on
 * the stage first, at most `limit` cards per column; `total` is the full count.
 */
export async function listFunnelColumns(db: Db, limit = FUNNEL_COLUMN_LIMIT): Promise<FunnelColumn[]> {
  const active = await listCandidates(db, { status: 'active' });
  return STAGES.map((stage) => {
    const items = active.filter((c) => c.stage === stage).sort((a, b) => a.stageSince - b.stageSince || a.id - b.id);
    return { stage, total: items.length, items: items.slice(0, limit) };
  });
}

export type CandidateOption = { id: number; name: string };

/** Choices of a candidate picker: active candidates only, by name. */
export async function listCandidateOptions(db: Db): Promise<CandidateOption[]> {
  const rows = await db
    .select({ id: candidates.id, firstName: candidates.firstName, lastName: candidates.lastName })
    .from(candidates)
    .where(eq(candidates.status, 'active'));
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
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(candidates).where(eq(candidates.id, change.candidateId));
    if (!current) notFound();
    if (current.status !== 'active') throw new AppError('candidates.errors.notActive');
    if (current.stage === change.toStage) throw new AppError('candidates.errors.sameStage');

    if (PLACEMENT_STAGES.includes(change.toStage)) {
      const [placement] = await tx
        .select()
        .from(placements)
        .where(and(eq(placements.candidateId, current.id), inArray(placements.status, ACTIVE_PLACEMENT_STATUSES)))
        .limit(1);
      if (!placement) throw new AppError('placements.errors.noActivePlacement');
      if (placement.status === 'agreed' || !placement.startDate) {
        await tx
          .update(placements)
          .set({ status: 'working', startDate: placement.startDate ?? today() })
          .where(eq(placements.id, placement.id));
      }
    }

    const now = Date.now();
    const [candidate] = await tx
      .update(candidates)
      .set({ stage: change.toStage, updatedAt: now })
      .where(eq(candidates.id, current.id))
      .returning();
    await tx.insert(stageHistory).values({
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
export async function setStatus(db: Db, id: number, status: CandidateStatus): Promise<Candidate> {
  if (status !== 'active') {
    const [working] = await db
      .select({ id: placements.id })
      .from(placements)
      .where(and(eq(placements.candidateId, id), eq(placements.status, 'working')))
      .limit(1);
    if (working) throw new AppError('candidates.errors.hasWorkingPlacement');
  }
  const [candidate] = await db
    .update(candidates)
    .set({ status, updatedAt: Date.now() })
    .where(eq(candidates.id, id))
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
    .where(eq(stageHistory.candidateId, candidateId))
    .orderBy(asc(stageHistory.at), asc(stageHistory.id));
  return rows.map((row) => ({ ...row.entry, userName: row.userName }));
}

/**
 * Deletes a candidate with its stage history and deadlines. Refuses when money
 * or documents are attached: those must not disappear silently.
 */
export async function deleteCandidate(db: Db, id: number): Promise<void> {
  await db.transaction(async (tx) => {
    const [candidate] = await tx.select({ id: candidates.id }).from(candidates).where(eq(candidates.id, id));
    if (!candidate) notFound();
    for (const table of [expenses, documents, placements, reimbursements]) {
      const [row] = await tx.select({ id: table.id }).from(table).where(eq(table.candidateId, id)).limit(1);
      if (row) throw new AppError('candidates.errors.hasRecords');
    }
    await tx.delete(candidates).where(eq(candidates.id, id));
  });
}
