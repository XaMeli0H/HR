import { z } from 'zod';

const optionalText = (max: number) => z.string().trim().max(max).optional();

/** Fields of the create/edit form; empty strings mean "not set". */
const employerFieldsSchema = z.object({
  name: z.string().trim().min(1).max(200),
  idno: optionalText(50),
  address: optionalText(300),
  contactName: optionalText(200),
  contactPhone: optionalText(50),
  contactEmail: z.union([z.literal(''), z.email()]).optional(),
  notes: optionalText(5000),
});

export const createEmployerSchema = employerFieldsSchema;
export const updateEmployerSchema = employerFieldsSchema.extend({ id: z.coerce.number().int().positive() });
export const idSchema = z.object({ id: z.coerce.number().int().positive() });

const optionalParam = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (Array.isArray(v) ? v[0] : v) || undefined, schema.optional()).catch(undefined);

/** List filters from the URL; unknown values are ignored rather than failing the page. */
export const employerFilterSchema = z
  .object({
    q: optionalParam(z.string().trim().max(100)),
    /** `archived=1`: include archived employers. */
    archived: optionalParam(z.literal('1')),
    /** 1-based page of the list; clamped by the service. */
    page: optionalParam(z.coerce.number().int().positive()),
  })
  .transform(({ q, archived, page }) => ({ q, includeArchived: archived === '1', page }));
