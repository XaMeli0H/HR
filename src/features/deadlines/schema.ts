import { z } from 'zod';

const id = z.coerce.number().int().positive();
const optionalId = z.union([z.literal('').transform(() => null), id]).optional();

/** Service errors carry the real messages; here only the shape is checked. */
export const createDeadlineSchema = z.object({
  title: z.string().trim().min(1, 'deadlines.errors.titleRequired').max(200),
  dueDate: z.iso.date('deadlines.errors.dateInvalid'),
  candidateId: optionalId,
  assignedUserId: optionalId,
  notes: z.string().trim().max(1000).optional(),
});

export const deadlineIdSchema = z.object({ id });

const optionalParam = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (Array.isArray(v) ? v[0] : v) || undefined, schema.optional()).catch(undefined);

export const HORIZONS = [7, 30, 90, 365] as const;
export const DEFAULT_HORIZON = 30;

/** Filters of the /deadlines page from the URL; bad values fall back to defaults. */
export const deadlineFilterSchema = z.object({
  horizon: z.preprocess(
    (v) => Number(Array.isArray(v) ? v[0] : v),
    z.union([z.literal(7), z.literal(30), z.literal(90), z.literal(365)]),
  ).catch(DEFAULT_HORIZON),
  source: optionalParam(z.enum(['manual', 'document', 'passport'])),
});
