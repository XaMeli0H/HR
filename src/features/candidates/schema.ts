import { z } from 'zod';
import { CANDIDATE_STATUS_FILTERS, CANDIDATE_STATUSES, REJECTION_REASONS } from '@/db/schema';
import { CURRENCIES, parseMoney } from '@/lib/money';
import { STAGES } from '@/lib/stages';

const optionalText = (max: number) => z.string().trim().max(max).optional();
const optionalDate = z.union([z.literal(''), z.iso.date()]).optional();

/** Empty text stays null; otherwise the amount must parse. */
const optionalMoney = z
  .string()
  .optional()
  .transform((text, ctx) => {
    if (!text?.trim()) return null;
    const value = parseMoney(text);
    if (value === null) ctx.addIssue({ code: 'custom', message: 'candidates.errors.salaryInvalid' });
    return value;
  });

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
  experience: optionalText(5000),
  desiredSalary: optionalMoney,
  desiredSalaryCurrency: z.enum(CURRENCIES).optional(),
  responsibleUserId: z
    .union([z.literal('').transform(() => null), z.coerce.number().int().positive()])
    .optional(),
});

/** On create a vacancy may be chosen: the candidate is added to its selection. */
export const createCandidateSchema = candidateFieldsSchema.extend({
  vacancyId: z
    .union([z.literal('').transform(() => null), z.coerce.number().int().positive()])
    .optional()
    .transform((v) => v ?? null),
});
export const updateCandidateSchema = candidateFieldsSchema.extend({ id: z.coerce.number().int().positive() });

export const changeStageSchema = z.object({
  candidateId: z.coerce.number().int().positive(),
  toStage: z.enum(STAGES),
  comment: optionalText(1000),
});

export const setStatusSchema = z.object({
  id: z.coerce.number().int().positive(),
  status: z.enum(CANDIDATE_STATUSES),
  /** required (by the service) when the status is `rejected`; ignored otherwise */
  rejectionReason: z
    .union([z.literal('').transform(() => undefined), z.enum(REJECTION_REASONS)])
    .optional(),
  rejectionComment: optionalText(1000),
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
  /** `local` = Moldova, `foreign` = any other country */
  direction: optionalParam(z.enum(['local', 'foreign'])),
  /** where the candidate is with an employer: `waiting` sent / at an interview, `ready` approved */
  pipeline: optionalParam(z.enum(['waiting', 'ready'])),
  /** a user id, or `none` for candidates without a responsible person */
  responsible: optionalParam(z.union([z.literal('none'), z.coerce.number().int().positive()])),
  vacancy: optionalParam(z.coerce.number().int().positive()),
  employer: optionalParam(z.coerce.number().int().positive()),
  addedFrom: optionalParam(z.iso.date()),
  addedTo: optionalParam(z.iso.date()),
  /** absent = newest added first */
  sort: optionalParam(z.enum(['days', 'days_asc'])),
  /** `1` = only active candidates who stay on their stage longer than the room's `staleDays` */
  stuck: optionalParam(z.literal('1')),
  /** `1` = only candidates it is time to contact (the dashboard «follow up» list) */
  followup: optionalParam(z.literal('1')),
  /** 1-based page of the list; clamped by the service. */
  page: optionalParam(z.coerce.number().int().positive()),
});
