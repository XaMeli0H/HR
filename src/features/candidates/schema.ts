import { z } from 'zod';
import { CANDIDATE_STATUS_FILTERS, CANDIDATE_STATUSES, REJECTION_REASONS } from '@/db/schema';
import { CURRENCIES, parseMoney } from '@/lib/money';
import { STAGES } from '@/lib/stages';
import { countryFromText, knownSource, OTHER, parseLanguages } from './profile';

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

const optionalUserId = z
  .union([z.literal('').transform(() => null), z.coerce.number().int().positive()])
  .optional();

/** Fields of the create/edit form; empty strings mean "not set". */
export const candidateFieldsSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  /** a country code, or `other` with the name typed in `countryOther` */
  country: z.string().trim().regex(/^([A-Za-z]{2}|other)$/, 'candidates.errors.countryInvalid'),
  countryOther: optionalText(100),
  birthDate: optionalDate,
  phone: optionalText(50),
  email: z.union([z.literal(''), z.email()]).optional(),
  messenger: optionalText(100),
  passportNumber: optionalText(50),
  passportExpiry: optionalDate,
  /** one of the listed sources, or `other` with the name typed in `sourceOther` */
  source: optionalText(200),
  sourceOther: optionalText(200),
  /** `ru,en` */
  languageCodes: optionalText(50).transform((v) => parseLanguages(v).join(',')),
  notes: optionalText(5000),
  experience: optionalText(5000),
  desiredSalary: optionalMoney,
  desiredSalaryCurrency: z.enum(CURRENCIES).optional(),
  responsibleUserId: optionalUserId,
  attractedByUserId: optionalUserId,
});

type OtherFields = { country: string; countryOther?: string; source?: string; sourceOther?: string };

/** Puts the typed country and source in place of `other`; a missing name is an error on its field. */
function resolveOther<T extends OtherFields>(input: T, ctx: z.RefinementCtx): Omit<T, 'countryOther' | 'sourceOther'> {
  const { countryOther, sourceOther, ...rest } = input;
  if (rest.country === OTHER && !countryOther) {
    ctx.addIssue({ code: 'custom', message: 'candidates.errors.countryOtherRequired', path: ['countryOther'] });
  }
  if (rest.source === OTHER && !sourceOther) {
    ctx.addIssue({ code: 'custom', message: 'candidates.errors.sourceOtherRequired', path: ['sourceOther'] });
  }
  return {
    ...rest,
    country: rest.country === OTHER ? countryFromText(countryOther ?? '') : rest.country.toUpperCase(),
    source: rest.source === OTHER ? (knownSource(sourceOther) ?? sourceOther) : rest.source,
  };
}

/** On create a vacancy may be chosen: the candidate is added to its selection. */
export const createCandidateSchema = candidateFieldsSchema.extend({
  vacancyId: z
    .union([z.literal('').transform(() => null), z.coerce.number().int().positive()])
    .optional()
    .transform((v) => v ?? null),
}).transform(resolveOther);
export const updateCandidateSchema = candidateFieldsSchema
  .extend({ id: z.coerce.number().int().positive() })
  .transform(resolveOther);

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
  /** a country code, or `other` = none of the main countries */
  country: optionalParam(z.string().regex(/^([A-Za-z]{2}|other)$/)),
  /** `local` = Moldova, `foreign` = any other country */
  direction: optionalParam(z.enum(['local', 'foreign'])),
  /** where the candidate is with an employer: `waiting` sent / at an interview, `ready` approved */
  pipeline: optionalParam(z.enum(['waiting', 'ready'])),
  /** a user id, or `none` for candidates without a responsible person */
  responsible: optionalParam(z.union([z.literal('none'), z.coerce.number().int().positive()])),
  /** who found the candidate: a user id, or `none` */
  attracted: optionalParam(z.union([z.literal('none'), z.coerce.number().int().positive()])),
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
