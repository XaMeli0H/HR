import { and, desc, eq, gt, inArray, type SQL } from 'drizzle-orm';
import type { Db } from '@/db';
import type { PlacementStatus } from '@/db/enums';
import { candidates, commissionAccruals, employers, placements, vacancies } from '@/db/schema';
import { AppError } from '@/lib/action';
import { monthOf } from '@/lib/dates';
import type { Currency } from '@/lib/money';

export type Placement = typeof placements.$inferSelect;
/** A placement plus the names shown next to it. */
export type PlacementListItem = Placement & { candidateName: string; vacancyTitle: string; employerName: string };

/** Statuses of the one current placement a candidate may have. */
export const ACTIVE_PLACEMENT_STATUSES = ['agreed', 'working'] as const satisfies readonly PlacementStatus[];

/** The commercial terms; on create, omitted salary and percent come from the vacancy. */
export type PlacementTerms = {
  salaryMinor?: number | null;
  currency?: Currency;
  commissionBps?: number | null;
  /** null / absent = commission for as long as the person works. */
  commissionMonths?: number | null;
  agreedAt: string;
  startDate?: string | null;
  notes?: string | null;
};
export type PlacementInput = PlacementTerms & { candidateId: number; vacancyId: number };

function notFound(): never {
  throw new AppError('placements.errors.notFound');
}

/** Salary strictly positive, 0 < percent ≤ 100 %, term empty or a whole number of months ≥ 1. */
function checkTerms(
  salaryMinor: number | null | undefined,
  commissionBps: number | null | undefined,
  months: number | null | undefined,
) {
  if (salaryMinor == null) throw new AppError('placements.errors.salaryRequired', 'salary');
  if (!Number.isSafeInteger(salaryMinor) || salaryMinor <= 0) {
    throw new AppError('placements.errors.salaryInvalid', 'salary');
  }
  if (commissionBps == null) throw new AppError('placements.errors.commissionRequired', 'commission');
  if (!Number.isInteger(commissionBps) || commissionBps <= 0 || commissionBps > 10_000) {
    throw new AppError('placements.errors.commissionInvalid', 'commission');
  }
  if (months != null && (!Number.isInteger(months) || months < 1)) {
    throw new AppError('placements.errors.monthsInvalid', 'commissionMonths');
  }
  return { salaryMinor, commissionBps, commissionMonths: months ?? null };
}

function textOrNull(value: string | null | undefined): string | null {
  return value?.trim() || null;
}

/**
 * Links an active candidate to an open vacancy. Refuses when the candidate
 * already has an agreed or working placement.
 */
export async function createPlacement(db: Db, input: PlacementInput): Promise<Placement> {
  return db.transaction(async (tx) => {
    const [candidate] = await tx
      .select({ status: candidates.status })
      .from(candidates)
      .where(eq(candidates.id, input.candidateId));
    if (!candidate) throw new AppError('candidates.errors.notFound');
    if (candidate.status !== 'active') throw new AppError('placements.errors.candidateNotActive');

    const [vacancy] = await tx.select().from(vacancies).where(eq(vacancies.id, input.vacancyId));
    if (!vacancy) throw new AppError('placements.errors.vacancyNotFound', 'vacancyId');
    if (vacancy.status !== 'open') throw new AppError('placements.errors.vacancyClosed', 'vacancyId');

    const fromVacancy = input.salaryMinor == null;
    const terms = checkTerms(
      fromVacancy ? vacancy.salaryMinor : input.salaryMinor,
      input.commissionBps ?? vacancy.defaultCommissionBps,
      input.commissionMonths,
    );

    const [active] = await tx
      .select({ id: placements.id })
      .from(placements)
      .where(and(eq(placements.candidateId, input.candidateId), inArray(placements.status, ACTIVE_PLACEMENT_STATUSES)))
      .limit(1);
    if (active) throw new AppError('placements.errors.alreadyActive');

    const [placement] = await tx
      .insert(placements)
      .values({
        candidateId: input.candidateId,
        vacancyId: input.vacancyId,
        ...terms,
        currency: fromVacancy ? vacancy.salaryCurrency : (input.currency ?? vacancy.salaryCurrency),
        agreedAt: input.agreedAt,
        startDate: input.startDate || null,
        status: 'agreed',
        notes: textOrNull(input.notes),
      })
      .returning();
    return placement;
  });
}

function assertActive(placement: Placement | undefined): Placement {
  if (!placement) notFound();
  if (!(ACTIVE_PLACEMENT_STATUSES as readonly string[]).includes(placement.status)) {
    throw new AppError('placements.errors.notActive');
  }
  return placement;
}

/**
 * Changes the terms of an agreed or working placement. Existing accruals keep
 * their snapshot; only months accrued later use the new terms.
 */
export async function updatePlacement(db: Db, id: number, input: PlacementTerms): Promise<Placement> {
  const current = assertActive((await db.select().from(placements).where(eq(placements.id, id)))[0]);
  const terms = checkTerms(input.salaryMinor, input.commissionBps, input.commissionMonths);
  const startDate = input.startDate || null;
  if (current.status === 'working' && !startDate) throw new AppError('placements.errors.startRequired', 'startDate');
  const [placement] = await db
    .update(placements)
    .set({
      ...terms,
      currency: input.currency ?? current.currency,
      agreedAt: input.agreedAt,
      startDate,
      notes: textOrNull(input.notes),
    })
    .where(eq(placements.id, id))
    .returning();
  return placement;
}

/**
 * Ends a started placement. Accruals already created for months after the end
 * month are removed while not yet received; a received one there is refused.
 */
export async function endPlacement(db: Db, id: number, endDate: string): Promise<Placement> {
  return db.transaction(async (tx) => {
    const current = assertActive((await tx.select().from(placements).where(eq(placements.id, id)))[0]);
    if (!current.startDate) throw new AppError('placements.errors.notStarted');
    if (endDate < current.startDate) throw new AppError('placements.errors.endBeforeStart', 'endDate');

    const afterEnd = and(eq(commissionAccruals.placementId, id), gt(commissionAccruals.period, monthOf(endDate)));
    const [received] = await tx
      .select({ id: commissionAccruals.id })
      .from(commissionAccruals)
      .where(and(afterEnd, eq(commissionAccruals.status, 'received')))
      .limit(1);
    if (received) throw new AppError('placements.errors.receivedAfterEnd', 'endDate');
    await tx.delete(commissionAccruals).where(afterEnd);

    const [placement] = await tx
      .update(placements)
      .set({ status: 'ended', endDate })
      .where(eq(placements.id, id))
      .returning();
    return placement;
  });
}

/** Cancels an agreed placement that has no accruals (the person did not come). */
export async function cancelPlacement(db: Db, id: number): Promise<Placement> {
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(placements).where(eq(placements.id, id));
    if (!current) notFound();
    if (current.status !== 'agreed') throw new AppError('placements.errors.notAgreed');
    const [accrual] = await tx
      .select({ id: commissionAccruals.id })
      .from(commissionAccruals)
      .where(eq(commissionAccruals.placementId, id))
      .limit(1);
    if (accrual) throw new AppError('placements.errors.hasAccruals');
    const [placement] = await tx
      .update(placements)
      .set({ status: 'cancelled' })
      .where(eq(placements.id, id))
      .returning();
    return placement;
  });
}

export type PlacementFilter = { candidateId?: number; vacancyId?: number; statuses?: readonly PlacementStatus[] };

/** Newest first, with candidate, vacancy and employer names. */
export async function listPlacements(db: Db, filter: PlacementFilter = {}): Promise<PlacementListItem[]> {
  const conditions: SQL[] = [];
  if (filter.candidateId) conditions.push(eq(placements.candidateId, filter.candidateId));
  if (filter.vacancyId) conditions.push(eq(placements.vacancyId, filter.vacancyId));
  if (filter.statuses) conditions.push(inArray(placements.status, [...filter.statuses]));
  const rows = await db
    .select({
      placement: placements,
      firstName: candidates.firstName,
      lastName: candidates.lastName,
      vacancyTitle: vacancies.title,
      employerName: employers.name,
    })
    .from(placements)
    .innerJoin(candidates, eq(candidates.id, placements.candidateId))
    .innerJoin(vacancies, eq(vacancies.id, placements.vacancyId))
    .innerJoin(employers, eq(employers.id, vacancies.employerId))
    .where(and(...conditions))
    .orderBy(desc(placements.id));
  return rows.map(({ placement, firstName, lastName, vacancyTitle, employerName }) => ({
    ...placement,
    candidateName: `${firstName} ${lastName}`,
    vacancyTitle,
    employerName,
  }));
}

/** The candidate's agreed or working placement, or null. */
export async function getActivePlacement(db: Db, candidateId: number): Promise<PlacementListItem | null> {
  const [placement] = await listPlacements(db, { candidateId, statuses: ACTIVE_PLACEMENT_STATUSES });
  return placement ?? null;
}
