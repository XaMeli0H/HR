import { and, eq, gte, inArray, isNull, lte, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db';
import { ACTIVE_VACANCY_STATUSES, CANDIDATE_STATUSES, EXPENSE_CATEGORIES, type CandidateStatus, type ExpenseCategory } from '@/db/enums';
import {
  candidates,
  commissionAccruals,
  employers,
  expenses,
  placements,
  reimbursements,
  stageHistory,
  vacancies,
} from '@/db/schema';
import { monthOf } from '@/lib/dates';
import { STAGES, type Stage } from '@/lib/stages';

/*
 * Read-only reports. Every figure is in the base currency, taken from the stored
 * snapshots (baseAmountMinor). Each table is aggregated with its own grouped
 * query and the results are combined here, so no correlated subqueries.
 */

const num = (value: unknown) => Number(value ?? 0);

/** Per-key sums of a grouped query, defaulting to 0. */
function sumMap<K extends string | number>(rows: { key: K; total: unknown }[]): Map<K, number> {
  return new Map(rows.map((r) => [r.key, num(r.total)]));
}

/** Locale-independent name order (fixed collation), ties by id, so output does not depend on the server's ICU default. */
function byName<K extends string>(a: { name: string } & Record<K, number>, b: { name: string } & Record<K, number>, id: K) {
  return a.name.localeCompare(b.name, 'ru') || a[id] - b[id];
}

export type DateRange = { from?: string; to?: string };

/** Per-person / per-employer reports: `onlyActive` leaves out inactive candidates / archived employers. */
export type ActiveOption = { onlyActive?: boolean };

/** Accrual rows of the commission period: accrued counts every row, received only the received ones. */
const receivedSum = sql<number>`coalesce(sum(case when ${commissionAccruals.status} = 'received' then ${commissionAccruals.baseAmountMinor} else 0 end), 0)`;
const accruedSum = sql<number>`coalesce(sum(${commissionAccruals.baseAmountMinor}), 0)`;

// Funnel

export type FunnelRow = { stage: Stage; active: number; reached: number };
export type FunnelReport = {
  stages: FunnelRow[];
  byStatus: Record<CandidateStatus, number>;
  totals: { active: number };
};

export async function funnelReport(db: Db): Promise<FunnelReport> {
  const [active, reached, statuses] = await Promise.all([
    db
      .select({ key: candidates.stage, total: sql<number>`count(*)` })
      .from(candidates)
      .where(and(eq(candidates.roomId, db.roomId), eq(candidates.status, 'active')))
      .groupBy(candidates.stage),
    db
      .select({ key: stageHistory.toStage, total: sql<number>`count(distinct ${stageHistory.candidateId})` })
      .from(stageHistory)
      .where(eq(stageHistory.roomId, db.roomId))
      .groupBy(stageHistory.toStage),
    db
      .select({ key: candidates.status, total: sql<number>`count(*)` })
      .from(candidates)
      .where(eq(candidates.roomId, db.roomId))
      .groupBy(candidates.status),
  ]);

  const activeBy = sumMap(active);
  const reachedBy = sumMap(reached);
  const statusBy = sumMap(statuses);
  const rows = STAGES.map((stage) => ({ stage, active: activeBy.get(stage) ?? 0, reached: reachedBy.get(stage) ?? 0 }));
  return {
    stages: rows,
    totals: { active: rows.reduce((sum, r) => sum + r.active, 0) },
    byStatus: Object.fromEntries(CANDIDATE_STATUSES.map((s) => [s, statusBy.get(s) ?? 0])) as Record<
      CandidateStatus,
      number
    >,
  };
}

// Expenses

export type ExpensesReport = {
  totalBaseMinor: number;
  byCategory: { category: ExpenseCategory; baseMinor: number }[];
  byCandidate: { candidateId: number; name: string; baseMinor: number }[];
};

export async function expensesReport(db: Db, { from, to }: DateRange): Promise<ExpensesReport> {
  const conditions: SQL[] = [eq(expenses.roomId, db.roomId)];
  if (from) conditions.push(gte(expenses.date, from));
  if (to) conditions.push(lte(expenses.date, to));
  const where = and(...conditions);

  const perCategory = sumMap(
    await db
      .select({ key: expenses.category, total: sql<number>`sum(${expenses.baseAmountMinor})` })
      .from(expenses)
      .where(where)
      .groupBy(expenses.category),
  );
  const perCandidate = await db
    .select({
      candidateId: candidates.id,
      firstName: candidates.firstName,
      lastName: candidates.lastName,
      total: sql<number>`sum(${expenses.baseAmountMinor})`,
    })
    .from(expenses)
    .innerJoin(candidates, and(eq(candidates.id, expenses.candidateId), eq(candidates.roomId, db.roomId)))
    .where(where)
    .groupBy(candidates.id);

  const byCategory = EXPENSE_CATEGORIES.filter((c) => (perCategory.get(c) ?? 0) !== 0).map((category) => ({
    category,
    baseMinor: perCategory.get(category) ?? 0,
  }));
  const byCandidate = perCandidate
    .map((r) => ({ candidateId: r.candidateId, name: `${r.firstName} ${r.lastName}`, baseMinor: num(r.total) }))
    .sort((a, b) => b.baseMinor - a.baseMinor || byName(a, b, 'candidateId'));
  return { totalBaseMinor: byCategory.reduce((sum, r) => sum + r.baseMinor, 0), byCategory, byCandidate };
}

// Commission

export type CommissionRow = { period: string; accruedBaseMinor: number; receivedBaseMinor: number };
export type CommissionReport = {
  rows: CommissionRow[];
  totals: { accruedBaseMinor: number; receivedBaseMinor: number };
};

/** `from` / `to` are dates; the periods of their months are included. */
export async function commissionReport(db: Db, { from, to }: DateRange): Promise<CommissionReport> {
  const conditions: SQL[] = [eq(commissionAccruals.roomId, db.roomId)];
  if (from) conditions.push(gte(commissionAccruals.period, monthOf(from)));
  if (to) conditions.push(lte(commissionAccruals.period, monthOf(to)));
  const found = await db
    .select({ period: commissionAccruals.period, accrued: accruedSum, received: receivedSum })
    .from(commissionAccruals)
    .where(and(...conditions))
    .groupBy(commissionAccruals.period)
    .orderBy(commissionAccruals.period);
  const rows = found.map((r) => ({
    period: r.period,
    accruedBaseMinor: num(r.accrued),
    receivedBaseMinor: num(r.received),
  }));
  return {
    rows,
    totals: {
      accruedBaseMinor: rows.reduce((sum, r) => sum + r.accruedBaseMinor, 0),
      receivedBaseMinor: rows.reduce((sum, r) => sum + r.receivedBaseMinor, 0),
    },
  };
}

// Payback

export type PaybackRow = {
  candidateId: number;
  name: string;
  expensesBaseMinor: number;
  reimbursedBaseMinor: number;
  accruedBaseMinor: number;
  receivedBaseMinor: number;
  balanceMinor: number;
};
export type PaybackTotals = Omit<PaybackRow, 'candidateId' | 'name'>;
export type PaybackReport = { rows: PaybackRow[]; totals: PaybackTotals };

/**
 * One row per candidate with any expense, reimbursement or accrual; balance =
 * received + reimbursed - expenses. With `onlyActive` only active candidates;
 * the totals always describe exactly the rows returned.
 */
export async function paybackReport(db: Db, { onlyActive = false }: ActiveOption = {}): Promise<PaybackReport> {
  const [spentRows, returnedRows, accruals, people] = await Promise.all([
    db
      .select({ key: expenses.candidateId, total: sql<number>`sum(${expenses.baseAmountMinor})` })
      .from(expenses)
      .where(eq(expenses.roomId, db.roomId))
      .groupBy(expenses.candidateId),
    db
      .select({ key: reimbursements.candidateId, total: sql<number>`sum(${reimbursements.baseAmountMinor})` })
      .from(reimbursements)
      .where(eq(reimbursements.roomId, db.roomId))
      .groupBy(reimbursements.candidateId),
    db
      .select({ candidateId: placements.candidateId, accrued: accruedSum, received: receivedSum })
      .from(commissionAccruals)
      .innerJoin(placements, and(eq(placements.id, commissionAccruals.placementId), eq(placements.roomId, db.roomId)))
      .where(eq(commissionAccruals.roomId, db.roomId))
      .groupBy(placements.candidateId),
    db
      .select({ id: candidates.id, firstName: candidates.firstName, lastName: candidates.lastName })
      .from(candidates)
      .where(and(eq(candidates.roomId, db.roomId), onlyActive ? eq(candidates.status, 'active') : undefined)),
  ]);
  const spent = sumMap(spentRows);
  const returned = sumMap(returnedRows);
  const accruedBy = new Map(accruals.map((a) => [a.candidateId, num(a.accrued)]));
  const receivedBy = new Map(accruals.map((a) => [a.candidateId, num(a.received)]));

  const involved = new Set([...spent.keys(), ...returned.keys(), ...accruedBy.keys()]);
  const rows = people
    .filter((p) => involved.has(p.id))
    .map((p): PaybackRow => {
      const expensesBaseMinor = spent.get(p.id) ?? 0;
      const reimbursedBaseMinor = returned.get(p.id) ?? 0;
      const receivedBaseMinor = receivedBy.get(p.id) ?? 0;
      return {
        candidateId: p.id,
        name: `${p.firstName} ${p.lastName}`,
        expensesBaseMinor,
        reimbursedBaseMinor,
        accruedBaseMinor: accruedBy.get(p.id) ?? 0,
        receivedBaseMinor,
        balanceMinor: receivedBaseMinor + reimbursedBaseMinor - expensesBaseMinor,
      };
    })
    .sort((a, b) => a.balanceMinor - b.balanceMinor || byName(a, b, 'candidateId'));

  const totals: PaybackTotals = {
    expensesBaseMinor: 0,
    reimbursedBaseMinor: 0,
    accruedBaseMinor: 0,
    receivedBaseMinor: 0,
    balanceMinor: 0,
  };
  for (const r of rows) {
    totals.expensesBaseMinor += r.expensesBaseMinor;
    totals.reimbursedBaseMinor += r.reimbursedBaseMinor;
    totals.accruedBaseMinor += r.accruedBaseMinor;
    totals.receivedBaseMinor += r.receivedBaseMinor;
    totals.balanceMinor += r.balanceMinor;
  }
  return { rows, totals };
}

// Employers

export type EmployerReportRow = {
  employerId: number;
  name: string;
  openVacancies: number;
  workingPlacements: number;
  accruedBaseMinor: number;
  receivedBaseMinor: number;
};

export type EmployersReport = {
  rows: EmployerReportRow[];
  totals: Omit<EmployerReportRow, 'employerId' | 'name'>;
};

/** One row per employer; with `onlyActive` archived employers are left out of rows and totals. */
export async function employersReport(db: Db, { onlyActive = false }: ActiveOption = {}): Promise<EmployersReport> {
  const [list, openRows, workingRows, commission] = await Promise.all([
    db
      .select({ id: employers.id, name: employers.name })
      .from(employers)
      .where(and(eq(employers.roomId, db.roomId), onlyActive ? isNull(employers.archivedAt) : undefined)),
    db
      .select({ key: vacancies.employerId, total: sql<number>`count(*)` })
      .from(vacancies)
      .where(and(eq(vacancies.roomId, db.roomId), inArray(vacancies.status, ACTIVE_VACANCY_STATUSES)))
      .groupBy(vacancies.employerId),
    db
      .select({ key: vacancies.employerId, total: sql<number>`count(*)` })
      .from(placements)
      .innerJoin(vacancies, and(eq(vacancies.id, placements.vacancyId), eq(vacancies.roomId, db.roomId)))
      .where(and(eq(placements.roomId, db.roomId), eq(placements.status, 'working')))
      .groupBy(vacancies.employerId),
    db
      .select({ employerId: vacancies.employerId, accrued: accruedSum, received: receivedSum })
      .from(commissionAccruals)
      .innerJoin(placements, and(eq(placements.id, commissionAccruals.placementId), eq(placements.roomId, db.roomId)))
      .innerJoin(vacancies, and(eq(vacancies.id, placements.vacancyId), eq(vacancies.roomId, db.roomId)))
      .where(eq(commissionAccruals.roomId, db.roomId))
      .groupBy(vacancies.employerId),
  ]);
  const open = sumMap(openRows);
  const working = sumMap(workingRows);
  const commissionBy = new Map(commission.map((c) => [c.employerId, c]));

  const rows = list
    .map((e) => ({
      employerId: e.id,
      name: e.name,
      openVacancies: open.get(e.id) ?? 0,
      workingPlacements: working.get(e.id) ?? 0,
      accruedBaseMinor: num(commissionBy.get(e.id)?.accrued),
      receivedBaseMinor: num(commissionBy.get(e.id)?.received),
    }))
    .sort((a, b) => byName(a, b, 'employerId'));
  const sum = (pick: (row: EmployerReportRow) => number) => rows.reduce((acc, row) => acc + pick(row), 0);
  return {
    rows,
    totals: {
      openVacancies: sum((r) => r.openVacancies),
      workingPlacements: sum((r) => r.workingPlacements),
      accruedBaseMinor: sum((r) => r.accruedBaseMinor),
      receivedBaseMinor: sum((r) => r.receivedBaseMinor),
    },
  };
}
