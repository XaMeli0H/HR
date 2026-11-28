import { and, desc, eq, gte, lte, type SQL } from 'drizzle-orm';
import type { Db } from '@/db';
import type { ReimbursementPayer } from '@/db/enums';
import { candidates, expenses, reimbursements } from '@/db/schema';
import { requireRate } from '@/features/settings/service';
import { AppError } from '@/lib/action';
import { toBase, type Currency } from '@/lib/money';
import { assertAmount, assertCandidate } from './service';

export type Reimbursement = typeof reimbursements.$inferSelect;

export type ReimbursementInput = {
  candidateId: number;
  payer: ReimbursementPayer;
  date: string;
  amountMinor: number;
  currency: Currency;
  /** Optional link to a specific expense of the same candidate. */
  expenseId?: number | null;
  notes?: string | null;
};

export async function addReimbursement(db: Db, input: ReimbursementInput, userId: number): Promise<Reimbursement> {
  assertAmount(input.amountMinor);
  await assertCandidate(db, input.candidateId);
  if (input.expenseId) {
    const [expense] = await db
      .select({ candidateId: expenses.candidateId, reimbursableBy: expenses.reimbursableBy })
      .from(expenses)
      .where(and(eq(expenses.id, input.expenseId), eq(expenses.roomId, db.roomId)));
    if (!expense) throw new AppError('expenses.errors.expenseNotFound', 'expenseId');
    if (expense.candidateId !== input.candidateId) throw new AppError('expenses.errors.expenseMismatch', 'expenseId');
    if (expense.reimbursableBy === 'none') throw new AppError('expenses.errors.expenseNotReimbursable', 'expenseId');
  }
  const baseAmountMinor = toBase(input.amountMinor, await requireRate(db, input.currency));
  const [row] = await db
    .insert(reimbursements)
    .values({
      roomId: db.roomId,
      candidateId: input.candidateId,
      payer: input.payer,
      date: input.date,
      amountMinor: input.amountMinor,
      currency: input.currency,
      baseAmountMinor,
      expenseId: input.expenseId || null,
      notes: input.notes?.trim() || null,
      createdByUserId: userId,
      createdAt: Date.now(),
    })
    .returning();
  return row;
}

export async function deleteReimbursement(db: Db, id: number): Promise<void> {
  const deleted = await db
    .delete(reimbursements)
    .where(and(eq(reimbursements.id, id), eq(reimbursements.roomId, db.roomId)))
    .returning({ id: reimbursements.id });
  if (deleted.length === 0) throw new AppError('expenses.errors.reimbursementNotFound');
}

export type ReimbursementFilter = { candidateId?: number; payer?: ReimbursementPayer; from?: string; to?: string };
export type ReimbursementListItem = Reimbursement & { candidateName: string };

/** Newest first; `from` and `to` are inclusive. */
export async function listReimbursements(db: Db, filter: ReimbursementFilter = {}): Promise<ReimbursementListItem[]> {
  const conditions: SQL[] = [eq(reimbursements.roomId, db.roomId)];
  if (filter.candidateId) conditions.push(eq(reimbursements.candidateId, filter.candidateId));
  if (filter.payer) conditions.push(eq(reimbursements.payer, filter.payer));
  if (filter.from) conditions.push(gte(reimbursements.date, filter.from));
  if (filter.to) conditions.push(lte(reimbursements.date, filter.to));
  const rows = await db
    .select({ r: reimbursements, firstName: candidates.firstName, lastName: candidates.lastName })
    .from(reimbursements)
    .innerJoin(candidates, and(eq(candidates.id, reimbursements.candidateId), eq(candidates.roomId, db.roomId)))
    .where(and(...conditions))
    .orderBy(desc(reimbursements.date), desc(reimbursements.id));
  return rows.map((row) => ({ ...row.r, candidateName: `${row.firstName} ${row.lastName}` }));
}
