import { z } from 'zod';
import { EXPENSE_CATEGORIES, REIMBURSABLE_BY, REIMBURSEMENT_PAYERS } from '@/db/enums';
import { CURRENCIES, parseMoney } from '@/lib/money';
import { STAGES } from '@/lib/stages';

const id = z.coerce.number().int().positive();
const optionalText = (max: number) => z.string().trim().max(max).optional();
const optionalId = z.union([z.literal('').transform(() => null), id]).optional();

/** Amount typed as text; `amountMinor` is what reaches the service. */
const amount = z
  .string()
  .transform((value) => parseMoney(value))
  .pipe(z.number({ message: 'expenses.errors.amountInvalid' }));

export const expenseFieldsSchema = z.object({
  candidateId: id,
  category: z.enum(EXPENSE_CATEGORIES),
  stage: z.union([z.literal('').transform(() => null), z.enum(STAGES)]).optional(),
  date: z.iso.date(),
  amount,
  currency: z.enum(CURRENCIES),
  reimbursableBy: z.enum(REIMBURSABLE_BY).default('none'),
  description: optionalText(1000),
});

export const createExpenseSchema = expenseFieldsSchema;
export const updateExpenseSchema = expenseFieldsSchema.extend({ id });

export const reimbursementSchema = z.object({
  candidateId: id,
  payer: z.enum(REIMBURSEMENT_PAYERS),
  date: z.iso.date(),
  amount,
  currency: z.enum(CURRENCIES),
  expenseId: optionalId,
  notes: optionalText(1000),
});

export const idSchema = z.object({ id });

const optionalParam = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (Array.isArray(v) ? v[0] : v) || undefined, schema.optional()).catch(undefined);

/** Filters of the all-expenses page from the URL; bad values are ignored. */
export const expenseFilterSchema = z.object({
  q: optionalParam(z.string().trim().max(100)),
  category: optionalParam(z.enum(EXPENSE_CATEGORIES)),
  from: optionalParam(z.iso.date()),
  to: optionalParam(z.iso.date()),
  /** 1-based page of the list; clamped by the service. */
  page: optionalParam(z.coerce.number().int().positive()),
});
