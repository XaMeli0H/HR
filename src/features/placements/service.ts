import { and, desc, eq, gt, inArray, type SQL } from 'drizzle-orm';
import type { Db } from '@/db';
import { isVacancyActive, type PlacementStatus } from '@/db/enums';
import { candidates, commissionAccruals, employers, placements, vacancies } from '@/db/schema';
import { isAccrualPeriod } from '@/features/commission/calc';
import { AppError } from '@/lib/action';
import { monthOf } from '@/lib/dates';
import { isPlacementDateInRange } from './dates';
import { isAmountInRange, type Currency } from '@/lib/money';
import type { Stage } from '@/lib/stages';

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

/** Candidate stages at which a placement with a start date is already a working one. */
const AT_WORK_STAGES: readonly Stage[] = ['working', 'commission'];

/**
 * Status of an agreed / working placement after its start date is set or
 * changed: a placement with a start date of a candidate already at work is working.
 */
function statusFor(current: PlacementStatus, startDate: string | null, stage: Stage): PlacementStatus {
  return current === 'agreed' && startDate && AT_WORK_STAGES.includes(stage) ? 'working' : current;
}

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
  if (!isAmountInRange(salaryMinor)) throw new AppError('common.errors.amountTooLarge', 'salary');
  if (commissionBps == null) throw new AppError('placements.errors.commissionRequired', 'commission');
  if (!Number.isInteger(commissionBps) || commissionBps <= 0 || commissionBps > 10_000) {
    throw new AppError('placements.errors.commissionInvalid', 'commission');
  }
  if (months != null && (!Number.isInteger(months) || months < 1)) {
    throw new AppError('placements.errors.monthsInvalid', 'commissionMonths');
  }
  return { salaryMinor, commissionBps, commissionMonths: months ?? null };
}

/** Refuses when the vacancy's employer is archived: nobody may start or resume work there. */
async function assertEmployerNotArchived(tx: Pick<Db, 'select'>, roomId: number, vacancyId: number): Promise<void> {
  const [row] = await tx
    .select({ archivedAt: employers.archivedAt })
    .from(vacancies)
    .innerJoin(employers, and(eq(employers.id, vacancies.employerId), eq(employers.roomId, roomId)))
    .where(and(eq(vacancies.id, vacancyId), eq(vacancies.roomId, roomId)));
  if (row && row.archivedAt !== null) throw new AppError('placements.errors.employerArchived', 'vacancyId');
}

function textOrNull(value: string | null | undefined): string | null {
  return value?.trim() || null;
}

/**
 * Links an active candidate to an open vacancy. Refuses when the candidate
 * already has an agreed or working placement.
 */
export async function createPlacement(db: Db, input: PlacementInput): Promise<Placement> {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const [candidate] = await tx
      .select({ status: candidates.status, stage: candidates.stage })
      .from(candidates)
      .where(and(eq(candidates.id, input.candidateId), eq(candidates.roomId, roomId)));
    if (!candidate) throw new AppError('candidates.errors.notFound');
    if (candidate.status !== 'active') throw new AppError('placements.errors.candidateNotActive');

    const [vacancy] = await tx
      .select()
      .from(vacancies)
      .where(and(eq(vacancies.id, input.vacancyId), eq(vacancies.roomId, roomId)));
    if (!vacancy) throw new AppError('placements.errors.vacancyNotFound', 'vacancyId');
    await assertEmployerNotArchived(tx, roomId, vacancy.id);
    if (!isVacancyActive(vacancy.status)) throw new AppError('placements.errors.vacancyClosed', 'vacancyId');

    const fromVacancy = input.salaryMinor == null;
    const terms = checkTerms(
      fromVacancy ? vacancy.salaryMinor : input.salaryMinor,
      input.commissionBps ?? vacancy.defaultCommissionBps,
      input.commissionMonths,
    );

    const [active] = await tx
      .select({ id: placements.id })
      .from(placements)
      .where(
        and(
          eq(placements.roomId, roomId),
          eq(placements.candidateId, input.candidateId),
          inArray(placements.status, ACTIVE_PLACEMENT_STATUSES),
        ),
      )
      .limit(1);
    if (active) throw new AppError('placements.errors.alreadyActive');

    const [placement] = await tx
      .insert(placements)
      .values({
        roomId,
        candidateId: input.candidateId,
        vacancyId: input.vacancyId,
        ...terms,
        currency: fromVacancy ? vacancy.salaryCurrency : (input.currency ?? vacancy.salaryCurrency),
        agreedAt: input.agreedAt,
        startDate: input.startDate || null,
        status: statusFor('agreed', input.startDate || null, candidate.stage),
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
 * their snapshot; only months accrued later use the new terms. Unreceived
 * accruals that fall outside the new start / term are removed; a received one
 * there refuses the change (undo "received" first). With a start date and the
 * candidate already at work, an agreed placement becomes working.
 */
export async function updatePlacement(db: Db, id: number, input: PlacementTerms): Promise<Placement> {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const current = assertActive((await tx.select().from(placements).where(and(eq(placements.id, id), eq(placements.roomId, roomId))))[0]);
    const terms = checkTerms(input.salaryMinor, input.commissionBps, input.commissionMonths);
    const startDate = input.startDate || null;
    if (current.status === 'working' && !startDate) {
      throw new AppError('placements.errors.startRequired', 'startDate');
    }

    const accruals = await tx
      .select({ id: commissionAccruals.id, period: commissionAccruals.period, status: commissionAccruals.status })
      .from(commissionAccruals)
      .where(and(eq(commissionAccruals.placementId, id), eq(commissionAccruals.roomId, roomId)));
    const outside = accruals.filter((a) => !isAccrualPeriod(a.period, startDate, current.endDate, terms.commissionMonths));
    if (outside.some((a) => a.status === 'received')) throw new AppError('placements.errors.receivedOutOfRange');
    if (outside.length > 0) {
      await tx.delete(commissionAccruals).where(
        and(
          eq(commissionAccruals.roomId, roomId),
          inArray(
            commissionAccruals.id,
            outside.map((a) => a.id),
          ),
        ),
      );
    }

    const [candidate] = await tx
      .select({ stage: candidates.stage })
      .from(candidates)
      .where(and(eq(candidates.id, current.candidateId), eq(candidates.roomId, roomId)));
    const [placement] = await tx
      .update(placements)
      .set({
        ...terms,
        currency: input.currency ?? current.currency,
        agreedAt: input.agreedAt,
        startDate,
        status: statusFor(current.status, startDate, candidate.stage),
        notes: textOrNull(input.notes),
      })
      .where(and(eq(placements.id, id), eq(placements.roomId, roomId)))
      .returning();
    return placement;
  });
}

/**
 * Undoes a mistaken start of work: the working placement is agreed again, without
 * a start date, and its unreceived accruals are removed. Refused once any accrual
 * was received. The candidate's stage is not changed here.
 */
export async function revertStart(db: Db, id: number): Promise<Placement> {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(placements)
      .where(and(eq(placements.id, id), eq(placements.roomId, roomId)));
    if (!current) notFound();
    if (current.status !== 'working') throw new AppError('placements.errors.notWorking');
    const [received] = await tx
      .select({ id: commissionAccruals.id })
      .from(commissionAccruals)
      .where(
        and(
          eq(commissionAccruals.placementId, id),
          eq(commissionAccruals.roomId, roomId),
          eq(commissionAccruals.status, 'received'),
        ),
      )
      .limit(1);
    if (received) throw new AppError('placements.errors.hasReceived');
    await tx
      .delete(commissionAccruals)
      .where(and(eq(commissionAccruals.placementId, id), eq(commissionAccruals.roomId, roomId)));
    const [placement] = await tx
      .update(placements)
      .set({ status: 'agreed', startDate: null })
      .where(and(eq(placements.id, id), eq(placements.roomId, roomId)))
      .returning();
    return placement;
  });
}

/**
 * Ends a working placement (an agreed one is refused: cancel it instead). Accruals already created for months after the end
 * month are removed while not yet received; a received one there is refused.
 */
export async function endPlacement(db: Db, id: number, endDate: string): Promise<Placement> {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const current = assertActive((await tx.select().from(placements).where(and(eq(placements.id, id), eq(placements.roomId, roomId))))[0]);
    // Only someone who actually worked can stop working; an agreement (even with a
    // planned start date) is cancelled instead, or it would accrue start..end.
    if (current.status !== 'working' || !current.startDate) throw new AppError('placements.errors.notStarted');
    if (!isPlacementDateInRange(endDate)) throw new AppError('placements.errors.endDateOutOfRange', 'endDate');
    if (endDate < current.startDate) throw new AppError('placements.errors.endBeforeStart', 'endDate');

    const afterEnd = and(
      eq(commissionAccruals.placementId, id),
      eq(commissionAccruals.roomId, roomId),
      gt(commissionAccruals.period, monthOf(endDate)),
    );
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
      .where(and(eq(placements.id, id), eq(placements.roomId, roomId)))
      .returning();
    return placement;
  });
}

/**
 * Undoes a mistaken end: the ended placement is working again, without an end
 * date. Accruals removed when it was ended are not recreated here ("accrue"
 * does that). Refused while the candidate has another agreed or working
 * placement, or is no longer active.
 */
export async function reopenPlacement(db: Db, id: number): Promise<Placement> {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(placements)
      .where(and(eq(placements.id, id), eq(placements.roomId, roomId)));
    if (!current) notFound();
    if (current.status !== 'ended') throw new AppError('placements.errors.notEnded');
    const [candidate] = await tx
      .select({ status: candidates.status })
      .from(candidates)
      .where(and(eq(candidates.id, current.candidateId), eq(candidates.roomId, roomId)));
    if (candidate.status !== 'active') throw new AppError('placements.errors.candidateNotActive');
    // archiveEmployer refuses while someone works there; resuming work must not get around that.
    await assertEmployerNotArchived(tx, roomId, current.vacancyId);
    const [other] = await tx
      .select({ id: placements.id })
      .from(placements)
      .where(
        and(
          eq(placements.roomId, roomId),
          eq(placements.candidateId, current.candidateId),
          inArray(placements.status, ACTIVE_PLACEMENT_STATUSES),
        ),
      )
      .limit(1);
    if (other) throw new AppError('placements.errors.alreadyActive');
    const [placement] = await tx
      .update(placements)
      .set({ status: 'working', endDate: null })
      .where(and(eq(placements.id, id), eq(placements.roomId, roomId)))
      .returning();
    return placement;
  });
}

/** Cancels an agreed placement that has no accruals (the person did not come). */
export async function cancelPlacement(db: Db, id: number): Promise<Placement> {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(placements)
      .where(and(eq(placements.id, id), eq(placements.roomId, roomId)));
    if (!current) notFound();
    if (current.status !== 'agreed') throw new AppError('placements.errors.notAgreed');
    const [accrual] = await tx
      .select({ id: commissionAccruals.id })
      .from(commissionAccruals)
      .where(and(eq(commissionAccruals.placementId, id), eq(commissionAccruals.roomId, roomId)))
      .limit(1);
    if (accrual) throw new AppError('placements.errors.hasAccruals');
    const [placement] = await tx
      .update(placements)
      .set({ status: 'cancelled' })
      .where(and(eq(placements.id, id), eq(placements.roomId, roomId)))
      .returning();
    return placement;
  });
}

export type PlacementFilter = { candidateId?: number; vacancyId?: number; statuses?: readonly PlacementStatus[] };

/** Newest first, with candidate, vacancy and employer names. */
export async function listPlacements(db: Db, filter: PlacementFilter = {}): Promise<PlacementListItem[]> {
  const conditions: SQL[] = [eq(placements.roomId, db.roomId)];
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
    .innerJoin(candidates, and(eq(candidates.id, placements.candidateId), eq(candidates.roomId, db.roomId)))
    .innerJoin(vacancies, and(eq(vacancies.id, placements.vacancyId), eq(vacancies.roomId, db.roomId)))
    .innerJoin(employers, and(eq(employers.id, vacancies.employerId), eq(employers.roomId, db.roomId)))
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
