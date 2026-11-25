import { z } from 'zod';
import { CANDIDATE_STATUS_FILTERS, CANDIDATE_STATUSES } from '@/db/schema';
import { STAGES } from '@/lib/stages';

const optionalText = (max: number) => z.string().trim().max(max).optional();
const optionalDate = z.union([z.literal(''), z.iso.date()]).optional();

/** Fields of the create/edit form; empty strings mean "not set". */
export const candidateFieldsSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'candidates.errors.countryInvalid'),
  birthDate: optionalDate,
  phone: optionalText(50),
  email: z.union([z.literal(''), z.email()]).optional(),
  messenger: optionalText(100),
  passportNumber: optionalText(50),
  passportExpiry: optionalDate,
  source: optionalText(200),
  profession: optionalText(200),
  languages: optionalText(200),
  notes: optionalText(5000),
  responsibleUserId: z
    .union([z.literal('').transform(() => null), z.coerce.number().int().positive()])
    .optional(),
});

export const createCandidateSchema = candidateFieldsSchema;
export const updateCandidateSchema = candidateFieldsSchema.extend({ id: z.coerce.number().int().positive() });

export const changeStageSchema = z.object({
  candidateId: z.coerce.number().int().positive(),
  toStage: z.enum(STAGES),
  comment: optionalText(1000),
});

export const setStatusSchema = z.object({
  id: z.coerce.number().int().positive(),
  status: z.enum(CANDIDATE_STATUSES),
});

export const idSchema = z.object({ id: z.coerce.number().int().positive() });

const optionalParam = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (Array.isArray(v) ? v[0] : v) || undefined, schema.optional()).catch(undefined);

/** List filters from the URL; unknown values are ignored rather than failing the page. */
export const candidateFilterSchema = z.object({
  q: optionalParam(z.string().trim().max(100)),
  stage: optionalParam(z.enum(STAGES)),
  /** Absent = `active` (the page default); `all` includes the inactive ones. */
  status: optionalParam(z.enum(CANDIDATE_STATUS_FILTERS)),
  country: optionalParam(z.string().regex(/^[A-Za-z]{2}$/)),
  /** 1-based page of the list; clamped by the service. */
  page: optionalParam(z.coerce.number().int().positive()),
});
