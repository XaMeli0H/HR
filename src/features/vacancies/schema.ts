import { z } from 'zod';
import { EMPLOYMENT_TYPES, RECRUITMENT_DIRECTIONS, SALARY_BASES, VACANCY_CANDIDATE_STAGES, VACANCY_STATUSES } from '@/db/enums';
import { CURRENCIES, parseMoney } from '@/lib/money';
import { parsePercentToBps } from './percent';

const optionalText = (max: number) => z.string().trim().max(max).optional();
/** Empty = not set. */
const optionalDate = z
  .union([z.literal(''), z.iso.date()])
  .optional()
  .transform((v) => v || null);
const optionalEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .union([z.literal(''), z.enum(values)])
    .optional()
    .transform((v) => (v ? (v as T[number]) : null));
const optionalId = z
  .union([z.literal('').transform(() => null), z.coerce.number().int().positive()])
  .optional()
  .transform((v) => v ?? null);

/** Ids of several people as one value: `3,5`. */
const idList = z
  .string()
  .optional()
  .transform((v) => (v ?? '').split(',').filter(Boolean).map(Number))
  .pipe(z.array(z.number().int().positive()).max(50));

const requiredId = z.preprocess(
  (v) => (v === '' || v === null ? undefined : v),
  z.coerce.number({ message: 'common.errors.required' }).int().positive(),
);

/** Empty text stays null; otherwise the parser must accept it. */
const optionalNumber = (parse: (text: string) => number | null, errorKey: string) =>
  z
    .string()
    .optional()
    .transform((text, ctx) => {
      if (!text?.trim()) return null;
      const value = parse(text);
      if (value === null) ctx.addIssue({ code: 'custom', message: errorKey });
      return value;
    });

/** Fields of the create/edit form; `salary` and `commission` are typed text. */
const vacancyFieldsSchema = z.object({
  employerId: z.coerce.number().int().positive(),
  title: z.string().trim().min(1).max(200),
  location: optionalText(200),
  headcount: z.coerce.number().int().min(1).max(10000),
  salary: optionalNumber(parseMoney, 'vacancies.errors.salaryInvalid'),
  salaryCurrency: z.enum(CURRENCIES),
  commission: optionalNumber(parsePercentToBps, 'vacancies.errors.commissionInvalid'),
  status: z.enum(VACANCY_STATUSES),
  notes: optionalText(5000),
  openedAt: optionalDate,
  searchFrom: optionalDate,
  searchUntil: optionalDate,
  employmentType: optionalEnum(EMPLOYMENT_TYPES),
  schedule: optionalText(500),
  requirements: optionalText(5000),
  duties: optionalText(5000),
  conditions: optionalText(5000),
  contactName: optionalText(200),
  contactPhone: optionalText(50),
  salaryMax: optionalNumber(parseMoney, 'vacancies.errors.salaryInvalid'),
  salaryBasis: optionalEnum(SALARY_BASES),
  recruitmentFee: optionalNumber(parseMoney, 'vacancies.errors.feeInvalid'),
  recruiterIds: idList,
  acceptedByUserId: optionalId,
  direction: optionalEnum(RECRUITMENT_DIRECTIONS),
  result: optionalText(5000),
  /** Checkbox: present (any value) when ticked. */
  urgent: z.preprocess((v) => v !== undefined && v !== null && v !== '' && v !== false, z.boolean()),
});

/** A new vacancy always says who took it from the client and who fills it. */
export const createVacancySchema = vacancyFieldsSchema.extend({
  recruiterIds: idList.refine((ids) => ids.length > 0, 'common.errors.required'),
  acceptedByUserId: requiredId,
});
export const updateVacancySchema = vacancyFieldsSchema.extend({ id: z.coerce.number().int().positive() });
export const idSchema = z.object({ id: z.coerce.number().int().positive() });

const optionalParam = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (Array.isArray(v) ? v[0] : v) || undefined, schema.optional()).catch(undefined);

/** List filters from the URL; unknown values are ignored rather than failing the page. */
export const vacancyFilterSchema = z
  .object({
    q: optionalParam(z.string().trim().max(100)),
    status: optionalParam(z.enum(VACANCY_STATUSES)),
    employerId: optionalParam(z.coerce.number().int().positive()),
    /** one of the responsible recruiters */
    userId: optionalParam(z.coerce.number().int().positive()),
    /** who took the vacancy from the client */
    acceptedBy: optionalParam(z.coerce.number().int().positive()),
    direction: optionalParam(z.enum(RECRUITMENT_DIRECTIONS)),
    /** `unassigned=1`: active vacancies not yet handed to a recruiter. */
    unassigned: optionalParam(z.literal('1')),
    /** `urgent=1`: only active vacancies marked urgent. */
    urgent: optionalParam(z.literal('1')),
    /** opened from / to, `YYYY-MM-DD` inclusive */
    from: optionalParam(z.iso.date()),
    to: optionalParam(z.iso.date()),
    /** `archived=1`: include vacancies of archived employers. */
    archived: optionalParam(z.literal('1')),
    /** 1-based page of the list; clamped by the service. */
    page: optionalParam(z.coerce.number().int().positive()),
  })
  .transform(({ archived, unassigned, urgent, ...rest }) => ({
    ...rest,
    unassigned: unassigned === '1',
    urgent: urgent === '1',
    includeArchived: archived === '1',
  }));

export const addVacancyCandidateSchema = z.object({
  vacancyId: z.coerce.number().int().positive(),
  candidateId: z.coerce.number().int().positive(),
});

export const updateVacancyCandidateSchema = z.object({
  id: z.coerce.number().int().positive(),
  stage: z.enum(VACANCY_CANDIDATE_STAGES),
  clientFeedback: optionalText(5000),
});
