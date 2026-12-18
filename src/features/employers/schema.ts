import { z } from 'zod';
import {
  EMPLOYER_INTERESTS,
  EMPLOYER_REFUSAL_REASONS,
  EMPLOYER_STATUSES,
  MANUAL_INTERACTION_TYPES,
  OFFER_REACTIONS,
  RECRUITMENT_DIRECTIONS,
} from '@/db/enums';

const optionalText = (max: number) => z.string().trim().max(max).optional();
const id = z.coerce.number().int().positive();
/** Empty = not set. */
const optionalDate = z
  .union([z.literal(''), z.iso.date('employers.errors.dateInvalid')])
  .optional()
  .transform((v) => v || null);
/** `HH:MM` or empty */
const optionalTime = z
  .union([z.literal(''), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'employers.errors.timeInvalid')])
  .optional()
  .transform((v) => v || undefined);
const optionalEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .union([z.literal(''), z.enum(values)])
    .optional()
    .transform((v) => (v ? (v as T[number]) : null));
const optionalId = z
  .union([z.literal('').transform(() => null), id])
  .optional()
  .transform((v) => v ?? null);

/** Fields of the create/edit form; empty strings mean "not set". */
const employerFieldsSchema = z.object({
  name: z.string().trim().min(1).max(200),
  idno: optionalText(50),
  address: optionalText(300),
  contactName: optionalText(200),
  contactPosition: optionalText(200),
  contactPhone: optionalText(50),
  contactEmail: z.union([z.literal(''), z.email()]).optional(),
  source: optionalText(200),
  salesUserId: optionalId,
  firstContactOn: optionalDate,
  interest: optionalEnum(EMPLOYER_INTERESTS),
  notes: optionalText(5000),
});

export const createEmployerSchema = employerFieldsSchema;
export const updateEmployerSchema = employerFieldsSchema.extend({ id: z.coerce.number().int().positive() });
export const idSchema = z.object({ id: z.coerce.number().int().positive() });

const optionalParam = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (Array.isArray(v) ? v[0] : v) || undefined, schema.optional()).catch(undefined);

export const EMPLOYER_SHOW = ['call', 'waiting', 'late'] as const;
export type EmployerShow = (typeof EMPLOYER_SHOW)[number];

/** List filters from the URL; unknown values are ignored rather than failing the page. */
export const employerFilterSchema = z
  .object({
    q: optionalParam(z.string().trim().max(100)),
    status: optionalParam(z.enum(EMPLOYER_STATUSES)),
    /** sales manager */
    userId: optionalParam(z.coerce.number().int().positive()),
    direction: optionalParam(z.enum(RECRUITMENT_DIRECTIONS)),
    /** dashboard lists: `call` contact due, `waiting` offer without answer, `late` waiting too long */
    show: optionalParam(z.enum(EMPLOYER_SHOW)),
    /** `archived=1`: include archived employers. */
    archived: optionalParam(z.literal('1')),
    /** 1-based page of the list; clamped by the service. */
    page: optionalParam(z.coerce.number().int().positive()),
  })
  .transform(({ q, status, userId, direction, show, archived, page }) => ({
    q,
    status,
    salesUserId: userId,
    direction,
    show,
    includeArchived: archived === '1',
    page,
  }));

export const statusSchema = z.object({
  employerId: id,
  status: z.enum(EMPLOYER_STATUSES),
  nextContactOn: optionalDate,
  nextContactTime: optionalTime,
  refusalReason: optionalEnum(EMPLOYER_REFUSAL_REASONS),
  refusalComment: optionalText(2000),
  comment: optionalText(2000),
});

export const interactionSchema = z.object({
  employerId: id,
  date: z.iso.date('employers.errors.dateInvalid'),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'employers.errors.timeInvalid'),
  type: z.enum(MANUAL_INTERACTION_TYPES),
  direction: optionalEnum(EMPLOYER_INTERESTS),
  result: z.string().trim().min(1, 'employers.errors.resultRequired').max(2000),
  comment: optionalText(5000),
  nextContactOn: optionalDate,
  nextContactTime: optionalTime,
  userId: optionalId,
});

export const offerFieldsSchema = z.object({
  title: z.string().trim().min(1, 'employers.errors.offerTitleRequired').max(300),
  direction: optionalEnum(EMPLOYER_INTERESTS),
  sentOn: z.iso.date('employers.errors.dateInvalid'),
  comment: optionalText(2000),
});

export const offerReactionSchema = z.object({
  id,
  reaction: z.enum(OFFER_REACTIONS),
  reactionComment: optionalText(2000),
  agreedTerms: optionalText(5000),
});
