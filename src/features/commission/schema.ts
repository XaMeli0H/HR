import { z } from 'zod';
import { ACCRUAL_STATUSES } from '@/db/enums';
import { parseMoney } from '@/lib/money';

const id = z.coerce.number().int().positive();
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

export const updateAccrualSchema = z.object({
  id,
  base: z
    .string()
    .transform((value) => parseMoney(value))
    .pipe(z.number({ message: 'commission.errors.baseInvalid' })),
});
export const markReceivedSchema = z.object({ id, receivedAt: z.iso.date() });
export const idSchema = z.object({ id });
/** Accrue one placement (candidate tab) or, without an id, every placement. */
export const generateSchema = z.object({ placementId: id.optional() });

const optionalParam = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (Array.isArray(v) ? v[0] : v) || undefined, schema.optional()).catch(undefined);

/** Filters of the commission page from the URL; bad values are ignored. */
export const commissionFilterSchema = z.object({
  period: optionalParam(z.string().regex(PERIOD)),
  status: optionalParam(z.enum(ACCRUAL_STATUSES)),
});
