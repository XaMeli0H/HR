import { z } from 'zod';
import { VACANCY_STATUSES } from '@/db/enums';
import { CURRENCIES, parseMoney } from '@/lib/money';
import { parsePercentToBps } from './percent';

const optionalText = (max: number) => z.string().trim().max(max).optional();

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
});

export const createVacancySchema = vacancyFieldsSchema;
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
    /** `archived=1`: include vacancies of archived employers. */
    archived: optionalParam(z.literal('1')),
    /** 1-based page of the list; clamped by the service. */
    page: optionalParam(z.coerce.number().int().positive()),
  })
  .transform(({ archived, ...rest }) => ({ ...rest, includeArchived: archived === '1' }));
