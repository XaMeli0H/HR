import { and, desc, eq, gte, lte, ne, sum, type SQL } from 'drizzle-orm';
import type { Db } from '@/db';
import type { ExpenseCategory, ReimbursableBy } from '@/db/enums';
import { candidates, expenses, reimbursements } from '@/db/schema';
import { requireRate } from '@/features/settings/service';
import { AppError } from '@/lib/action';
import { isAmountInRange, toBase, type Currency } from '@/lib/money';
import { PAGE_SIZE, paginate, type Paginated } from '@/lib/paginate';
import type { Stage } from '@/lib/stages';

export type Expense = typeof expenses.$inferSelect;

export type ExpenseInput = {
  candidateId: number;
  category: ExpenseCategory;
  stage?: Stage | null;
  date: string;
  amountMinor: number;
  currency: Currency;
  reimbursableBy?: ReimbursableBy;
  description?: string | null;
};

/** Amounts are strictly positive whole minor units, at most MAX_AMOUNT_MINOR. */
export function assertAmount(amountMinor: number): void {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    throw new AppError('expenses.errors.amountInvalid', 'amount');
  }
  if (!isAmountInRange(amountMinor)) throw new AppError('common.errors.amountTooLarge', 'amount');
}

export async function assertCandidate(db: Db, candidateId: number): Promise<void> {
  const [row] = await db.select({ id: candidates.id }).from(candidates)
    .where(and(eq(candidates.id, candidateId), eq(candidates.roomId, db.roomId)));
  if (!row) throw new AppError('candidates.errors.notFound');
}

function toRow(input: ExpenseInput) {
  return {
    candidateId: input.candidateId,
    category: input.category,
    stage: input.stage ?? null,
    date: input.date,
    amountMinor: input.amountMinor,
    currency: input.currency,
    reimbursableBy: input.reimbursableBy ?? 'none',
    description: input.description?.trim() || null,
  } as const;
}

/** The base amount is fixed here, at the current rate, and never recomputed by rate changes. */
export async function addExpense(db: Db, input: ExpenseInput, userId: number): Promise<Expense> {
  assertAmount(input.amountMinor);
  await assertCandidate(db, input.candidateId);
  const baseAmountMinor = toBase(input.amountMinor, await requireRate(db, input.currency));
  const [row] = await db
    .insert(expenses)
    .values({ ...toRow(input), roomId: db.roomId, baseAmountMinor, createdByUserId: userId, createdAt: Date.now() })
    .returning();
  return row;
}

/** Editing the amount or currency re-converts at the current rate; other edits keep the base amount. */
export async function updateExpense(db: Db, id: number, input: ExpenseInput): Promise<Expense> {
  assertAmount(input.amountMinor);
  const [current] = await db
    .select()
    .from(expenses)
    .where(and(eq(expenses.id, id), eq(expenses.roomId, db.roomId)));
  if (!current) throw new AppError('expenses.errors.notFound');
  if (current.candidateId !== input.candidateId) throw new AppError('expenses.errors.notFound');
  if ((input.reimbursableBy ?? 'none') === 'none' && current.reimbursableBy !== 'none') {
    const [linked] = await db
      .select({ id: reimbursements.id })
      .from(reimbursements)
      .where(and(eq(reimbursements.expenseId, id), eq(reimbursements.roomId, db.roomId)))
      .limit(1);
    if (linked) throw new AppError('expenses.errors.reimbursableLinked', 'reimbursableBy');
  }
  const changed = current.amountMinor !== input.amountMinor || current.currency !== input.currency;
  const baseAmountMinor = changed
    ? toBase(input.amountMinor, await requireRate(db, input.currency))
    : current.baseAmountMinor;
  const [row] = await db
    .update(expenses)
    .set({ ...toRow(input), baseAmountMinor })
    .where(and(eq(expenses.id, id), eq(expenses.roomId, db.roomId)))
    .returning();
  return row;
}

export async function deleteExpense(db: Db, id: number): Promise<void> {
  const roomId = db.roomId;
  await db.transaction(async (tx) => {
    const [linked] = await tx
      .select({ id: reimbursements.id })
      .from(reimbursements)
      .where(and(eq(reimbursements.expenseId, id), eq(reimbursements.roomId, roomId)))
      .limit(1);
    if (linked) throw new AppError('expenses.errors.hasReimbursements');
    const deleted = await tx
      .delete(expenses)
      .where(and(eq(expenses.id, id), eq(expenses.roomId, roomId)))
      .returning({ id: expenses.id });
    if (deleted.length === 0) throw new AppError('expenses.errors.notFound');
  });
}

export type ExpenseFilter = {
  candidateId?: number;
  category?: ExpenseCategory;
  from?: string;
  to?: string;
  /** Candidate name search. */
  q?: string;
};
export type ExpenseListItem = Expense & { candidateName: string };

/** Newest first; `from` and `to` are inclusive. `q` is matched in JS (SQLite folds only ASCII case). */
export async function listExpenses(db: Db, filter: ExpenseFilter = {}): Promise<ExpenseListItem[]> {
  const conditions: SQL[] = [eq(expenses.roomId, db.roomId)];
  if (filter.candidateId) conditions.push(eq(expenses.candidateId, filter.candidateId));
  if (filter.category) conditions.push(eq(expenses.category, filter.category));
  if (filter.from) conditions.push(gte(expenses.date, filter.from));
  if (filter.to) conditions.push(lte(expenses.date, filter.to));
  const rows = await db
    .select({ expense: expenses, firstName: candidates.firstName, lastName: candidates.lastName })
    .from(expenses)
    .innerJoin(candidates, and(eq(candidates.id, expenses.candidateId), eq(candidates.roomId, db.roomId)))
    .where(and(...conditions))
    .orderBy(desc(expenses.date), desc(expenses.id));
  const q = filter.q?.trim().toLocaleLowerCase();
  return rows
    .filter((r) => !q || `${r.firstName} ${r.lastName}\n${r.lastName} ${r.firstName}`.toLocaleLowerCase().includes(q))
    .map((r) => ({ ...r.expense, candidateName: `${r.firstName} ${r.lastName}` }));
}

export type ExpensePage = Paginated<ExpenseListItem> & {
  /** Base-currency sum of every matching row, not only the page. */
  totalBaseMinor: number;
};

/**
 * The all-expenses page: one page of `listExpenses` plus the total of the whole
 * filter. Inactive people are always included: this is money really spent.
 */
export async function listExpensesPage(
  db: Db,
  filter: ExpenseFilter & { page?: number },
  pageSize = PAGE_SIZE,
): Promise<ExpensePage> {
  const { page = 1, ...rest } = filter;
  const all = await listExpenses(db, rest);
  return { ...paginate(all, page, pageSize), totalBaseMinor: all.reduce((sum, r) => sum + r.baseAmountMinor, 0) };
}

export type ExpenseTotals = {
  baseTotalMinor: number;
  byCategory: Record<string, number>;
  reimbursableBaseMinor: number;
  reimbursedBaseMinor: number;
  outstandingBaseMinor: number;
};

/** Separate grouped queries: no correlated subqueries, so candidates cannot be mixed. */
export async function expenseTotals(db: Db, candidateId: number): Promise<ExpenseTotals> {
  const [perCategory, [reimbursable], [reimbursed]] = await Promise.all([
    db
      .select({ category: expenses.category, total: sum(expenses.baseAmountMinor) })
      .from(expenses)
      .where(and(eq(expenses.candidateId, candidateId), eq(expenses.roomId, db.roomId)))
      .groupBy(expenses.category),
    db
      .select({ total: sum(expenses.baseAmountMinor) })
      .from(expenses)
      .where(and(eq(expenses.candidateId, candidateId), eq(expenses.roomId, db.roomId), ne(expenses.reimbursableBy, 'none'))),
    db
      .select({ total: sum(reimbursements.baseAmountMinor) })
      .from(reimbursements)
      .where(and(eq(reimbursements.candidateId, candidateId), eq(reimbursements.roomId, db.roomId))),
  ]);

  const byCategory: Record<string, number> = {};
  for (const row of perCategory) byCategory[row.category] = Number(row.total ?? 0);
  const reimbursableBaseMinor = Number(reimbursable?.total ?? 0);
  const reimbursedBaseMinor = Number(reimbursed?.total ?? 0);
  return {
    baseTotalMinor: Object.values(byCategory).reduce((a, b) => a + b, 0),
    byCategory,
    reimbursableBaseMinor,
    reimbursedBaseMinor,
    outstandingBaseMinor: Math.max(0, reimbursableBaseMinor - reimbursedBaseMinor),
  };
}
