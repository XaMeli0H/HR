import { z } from 'zod';
import { parsePercentToBps } from '@/features/vacancies/percent';
import { CURRENCIES, parseMoney } from '@/lib/money';
import { isPlacementDateInRange } from './dates';

const id = z.coerce.number().int().positive();
const emptyToNull = z.literal('').transform(() => null);

/** Salary typed as text; empty = take it from the vacancy (on create). */
const salary = z.union([
  emptyToNull,
  z
    .string()
    .transform((value) => parseMoney(value))
    .pipe(z.number({ message: 'placements.errors.salaryInvalid' })),
]);

/** Percent typed as text ("12,5"), converted to basis points; empty = from the vacancy (on create). */
const commission = z.union([
  emptyToNull,
  z
    .string()
    .transform((value) => parsePercentToBps(value))
    .pipe(z.number({ message: 'placements.errors.commissionInvalid' })),
]);

/** Empty = no term (for as long as the person works). */
const commissionMonths = z.union([
  emptyToNull,
  z.coerce
    .number({ message: 'placements.errors.monthsInvalid' })
    .int('placements.errors.monthsInvalid')
    .min(1, 'placements.errors.monthsInvalid'),
]);

/** A typo in the year would otherwise create dozens of accruals in one click. */
const startDate = z.union([
  emptyToNull,
  z.iso.date().refine(isPlacementDateInRange, 'placements.errors.startDateOutOfRange'),
]);

const termsSchema = z.object({
  salary,
  currency: z.enum(CURRENCIES),
  commission,
  commissionMonths,
  agreedAt: z.iso.date(),
  startDate: startDate.optional(),
  notes: z.string().trim().max(2000).optional(),
});

export const createPlacementSchema = termsSchema.extend({ candidateId: id, vacancyId: id });
export const updatePlacementSchema = termsSchema.extend({ id });
export const endPlacementSchema = z.object({
  id,
  endDate: z.iso.date().refine(isPlacementDateInRange, 'placements.errors.endDateOutOfRange'),
});
export const idSchema = z.object({ id });
