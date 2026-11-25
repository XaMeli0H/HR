'use server';

import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { authedAction } from '@/lib/action';
import { addReimbursement, deleteReimbursement } from './reimbursements';
import { createExpenseSchema, idSchema, reimbursementSchema, updateExpenseSchema } from './schema';
import { addExpense, deleteExpense, updateExpense } from './service';

/** Expenses show on the candidate tab and the global list; the layout holds the card header. */
function revalidateExpenses() {
  revalidatePath('/candidates', 'layout');
  revalidatePath('/expenses');
}

export const addExpenseAction = authedAction(createExpenseSchema, async ({ amount, ...input }, user) => {
  const { id } = await addExpense(db, { ...input, amountMinor: amount }, user.id);
  revalidateExpenses();
  return { id };
});

export const updateExpenseAction = authedAction(updateExpenseSchema, async ({ id, amount, ...input }) => {
  await updateExpense(db, id, { ...input, amountMinor: amount });
  revalidateExpenses();
  return { id };
});

export const deleteExpenseAction = authedAction(idSchema, async ({ id }) => {
  await deleteExpense(db, id);
  revalidateExpenses();
});

export const addReimbursementAction = authedAction(reimbursementSchema, async ({ amount, ...input }, user) => {
  const { id } = await addReimbursement(db, { ...input, amountMinor: amount }, user.id);
  revalidateExpenses();
  return { id };
});

export const deleteReimbursementAction = authedAction(idSchema, async ({ id }) => {
  await deleteReimbursement(db, id);
  revalidateExpenses();
});
