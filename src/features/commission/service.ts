import { and, asc, eq, inArray, isNotNull, sum, type SQL } from 'drizzle-orm';
import type { Db } from '@/db';
import type { AccrualStatus, PlacementStatus } from '@/db/enums';
import { candidates, commissionAccruals, employers, placements, vacancies } from '@/db/schema';
import { requireRate } from '@/features/settings/service';
import { AppError } from '@/lib/action';
import { isAmountInRange, percentOf, toBase } from '@/lib/money';
import { accrualPeriods } from './calc';

export type Accrual = typeof commissionAccruals.$inferSelect;
/** An accrual plus who and where it comes from. */
export type AccrualListItem = Accrual & {
  candidateId: number;
  candidateName: string;
  vacancyTitle: string;
  employerName: string;
};

function notFound(): never {
  throw new AppError('commission.errors.notFound');
}

/**
 * Only people who actually work earn commission: an agreed placement never
 * accrues, whatever its planned start date; an ended one keeps its months.
 */
export const ACCRUING_PLACEMENT_STATUSES = ['working', 'ended'] as const satisfies readonly PlacementStatus[];

function accrues(status: PlacementStatus): boolean {
  return (ACCRUING_PLACEMENT_STATUSES as readonly PlacementStatus[]).includes(status);
}

/**
 * Creates the missing monthly accruals of a working or ended placement up to `upTo` (`YYYY-MM`),
 * each a snapshot of the placement's current salary, percent and currency, in
 * the base currency at the current rate. Existing rows are never modified;
 * concurrent runs cannot duplicate a month (unique placement + period).
 * Returns how many rows were inserted.
 */
export async function generateAccruals(db: Db, placementId: number, upTo: string): Promise<number> {
  const [placement] = await db
    .select()
    .from(placements)
    .where(and(eq(placements.id, placementId), eq(placements.roomId, db.roomId)));
  if (!placement) throw new AppError('placements.errors.notFound');
  if (!placement.startDate || !accrues(placement.status)) return 0;

  const existing = await db
    .select({ period: commissionAccruals.period })
    .from(commissionAccruals)
    .where(and(eq(commissionAccruals.placementId, placementId), eq(commissionAccruals.roomId, db.roomId)));
  const have = new Set(existing.map((row) => row.period));
  const missing = accrualPeriods(placement.startDate, placement.endDate, placement.commissionMonths, upTo).filter(
    (period) => !have.has(period),
  );
  if (missing.length === 0) return 0;

  const rate = await requireRate(db, placement.currency);
  const amountMinor = percentOf(placement.salaryMinor, placement.commissionBps);
  const inserted = await db
    .insert(commissionAccruals)
    .values(
      missing.map((period) => ({
        roomId: db.roomId,
        placementId,
        period,
        baseMinor: placement.salaryMinor,
        commissionBps: placement.commissionBps,
        amountMinor,
        currency: placement.currency,
        baseAmountMinor: toBase(amountMinor, rate),
        status: 'accrued' as const,
      })),
    )
    .onConflictDoNothing({ target: [commissionAccruals.placementId, commissionAccruals.period] })
    .returning({ id: commissionAccruals.id });
  return inserted.length;
}

/** Runs generateAccruals for every started working or ended placement; returns the total inserted. */
export async function generateAllAccruals(db: Db, upTo: string): Promise<number> {
  const eligible = await db
    .select({ id: placements.id })
    .from(placements)
    .where(
      and(
        eq(placements.roomId, db.roomId),
        isNotNull(placements.startDate),
        inArray(placements.status, [...ACCRUING_PLACEMENT_STATUSES]),
      ),
    )
    .orderBy(asc(placements.id));
  let total = 0;
  for (const { id } of eligible) total += await generateAccruals(db, id, upTo);
  return total;
}

/**
 * Corrects the salary base of an accrual not yet received (e.g. a partial first
 * month; 0 = no commission this month, the month stays so it is not accrued again). The amount is recomputed with the row's own percent, the base-currency
 * amount at the current rate.
 */
export async function updateAccrual(db: Db, id: number, input: { baseMinor: number }): Promise<Accrual> {
  if (!Number.isSafeInteger(input.baseMinor) || input.baseMinor < 0) {
    throw new AppError('commission.errors.baseInvalid', 'base');
  }
  if (!isAmountInRange(input.baseMinor)) throw new AppError('common.errors.amountTooLarge', 'base');
  const [current] = await db
    .select()
    .from(commissionAccruals)
    .where(and(eq(commissionAccruals.id, id), eq(commissionAccruals.roomId, db.roomId)));
  if (!current) notFound();
  if (current.status !== 'accrued') throw new AppError('commission.errors.alreadyReceived');
  const amountMinor = percentOf(input.baseMinor, current.commissionBps);
  const baseAmountMinor = toBase(amountMinor, await requireRate(db, current.currency));
  const [row] = await db
    .update(commissionAccruals)
    .set({ baseMinor: input.baseMinor, amountMinor, baseAmountMinor })
    .where(
      and(eq(commissionAccruals.id, id), eq(commissionAccruals.roomId, db.roomId), eq(commissionAccruals.status, 'accrued')),
    )
    .returning();
  return row ?? notFound();
}

/** Moves an accrual from one status to the other; refuses a row not in `from` (no silent overwrite). */
async function setReceived(db: Db, id: number, from: AccrualStatus, receivedAt: string | null): Promise<Accrual> {
  const [row] = await db
    .update(commissionAccruals)
    .set({ status: receivedAt ? 'received' : 'accrued', receivedAt })
    .where(and(eq(commissionAccruals.id, id), eq(commissionAccruals.roomId, db.roomId), eq(commissionAccruals.status, from)))
    .returning();
  if (row) return row;
  const [exists] = await db
    .select({ id: commissionAccruals.id })
    .from(commissionAccruals)
    .where(and(eq(commissionAccruals.id, id), eq(commissionAccruals.roomId, db.roomId)));
  if (!exists) notFound();
  throw new AppError(from === 'accrued' ? 'commission.errors.alreadyReceived' : 'commission.errors.notReceived');
}

/** Marks the money as received on `receivedAt` (`YYYY-MM-DD`); refuses an already received accrual. */
export async function markReceived(db: Db, id: number, receivedAt: string): Promise<Accrual> {
  return setReceived(db, id, 'accrued', receivedAt);
}

/** Undoes markReceived: back to accrued, without a date; refuses an accrual that is not received. */
export async function unmarkReceived(db: Db, id: number): Promise<Accrual> {
  return setReceived(db, id, 'received', null);
}

export type AccrualFilter = { placementId?: number; candidateId?: number; period?: string; status?: AccrualStatus };

/** By month, then by candidate name. */
export async function listAccruals(db: Db, filter: AccrualFilter = {}): Promise<AccrualListItem[]> {
  const conditions: SQL[] = [eq(commissionAccruals.roomId, db.roomId)];
  if (filter.placementId) conditions.push(eq(commissionAccruals.placementId, filter.placementId));
  if (filter.candidateId) conditions.push(eq(placements.candidateId, filter.candidateId));
  if (filter.period) conditions.push(eq(commissionAccruals.period, filter.period));
  if (filter.status) conditions.push(eq(commissionAccruals.status, filter.status));
  const rows = await db
    .select({
      accrual: commissionAccruals,
      candidateId: candidates.id,
      firstName: candidates.firstName,
      lastName: candidates.lastName,
      vacancyTitle: vacancies.title,
      employerName: employers.name,
    })
    .from(commissionAccruals)
    .innerJoin(placements, and(eq(placements.id, commissionAccruals.placementId), eq(placements.roomId, db.roomId)))
    .innerJoin(candidates, and(eq(candidates.id, placements.candidateId), eq(candidates.roomId, db.roomId)))
    .innerJoin(vacancies, and(eq(vacancies.id, placements.vacancyId), eq(vacancies.roomId, db.roomId)))
    .innerJoin(employers, and(eq(employers.id, vacancies.employerId), eq(employers.roomId, db.roomId)))
    .where(and(...conditions))
    .orderBy(
      asc(commissionAccruals.period),
      asc(candidates.firstName),
      asc(candidates.lastName),
      asc(commissionAccruals.id),
    );
  return rows.map(({ accrual, firstName, lastName, ...names }) => ({
    ...accrual,
    ...names,
    candidateName: `${firstName} ${lastName}`,
  }));
}

/** Base-currency sums over all placements of a candidate; `accrued` includes the received rows. */
export async function commissionTotals(
  db: Db,
  candidateId: number,
): Promise<{ accruedBaseMinor: number; receivedBaseMinor: number }> {
  const total = (status?: AccrualStatus) =>
    db
      .select({ total: sum(commissionAccruals.baseAmountMinor) })
      .from(commissionAccruals)
      .innerJoin(placements, and(eq(placements.id, commissionAccruals.placementId), eq(placements.roomId, db.roomId)))
      .where(
        and(
          eq(commissionAccruals.roomId, db.roomId),
          eq(placements.candidateId, candidateId),
          status ? eq(commissionAccruals.status, status) : undefined,
        ),
      );
  const [[accrued], [received]] = await Promise.all([total(), total('received')]);
  return { accruedBaseMinor: Number(accrued?.total ?? 0), receivedBaseMinor: Number(received?.total ?? 0) };
}
