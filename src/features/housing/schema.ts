import { z } from 'zod';
import {
  HOUSING_CHARGE_PAYERS,
  HOUSING_COST_CATEGORIES,
  HOUSING_OWNERSHIPS,
  HOUSING_UNIT_KINDS,
} from '@/db/enums';
import { CURRENCIES, parseMoney } from '@/lib/money';
import { BED_STATUSES, SOON_DAYS_CHOICES } from './status';

const id = z.coerce.number().int().positive();
const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).optional();
const optionalId = z.union([z.literal('').transform(() => null), id]).optional();
const date = z.iso.date();
/** '' = no date (open-ended). */
const optionalDate = z.union([z.literal('').transform(() => null), date]).optional();
const amount = z
  .string()
  .transform((value) => (value.trim() === '' ? 0 : parseMoney(value)))
  .pipe(z.number({ message: 'common.errors.invalid' }));

export const idSchema = z.object({ id });

export const locationSchema = z.object({
  name: text(200),
  managerUserId: optionalId,
  notes: optionalText(2000),
});

const propertyFields = z.object({
  name: text(200),
  address: optionalText(300),
  ownership: z.enum(HOUSING_OWNERSHIPS),
  siteContactName: optionalText(200),
  siteContactPhone: optionalText(50),
  rules: optionalText(5000),
  notes: optionalText(5000),
});
export const createPropertySchema = propertyFields.extend({ locationId: id });
export const updatePropertySchema = propertyFields.extend({ id });

export const unitSchema = z.object({
  propertyId: id,
  floor: optionalText(20),
  number: text(20),
  kind: z.enum(HOUSING_UNIT_KINDS),
  bedCount: z.coerce.number().int().min(1).max(30),
});

export const unitIdSchema = z.object({ unitId: id });
export const bedIdSchema = z.object({ bedId: id });

const charge = {
  payer: z.enum(HOUSING_CHARGE_PAYERS).default('none'),
  monthly: amount,
  currency: z.enum(CURRENCIES),
};

export const checkInSchema = z.object({
  bedId: id,
  candidateId: id,
  checkInDate: date,
  /** auto: from the placement or a permit; none: open-ended; date: `plannedCheckOutDate` */
  plannedMode: z.enum(['auto', 'none', 'date']).default('auto'),
  plannedCheckOutDate: optionalDate,
  comment: optionalText(1000),
  ...charge,
});

export const plannedCheckOutSchema = z.object({ stayId: id, date: optionalDate });
export const checkOutSchema = z.object({ stayId: id, date });
export const moveSchema = z.object({ stayId: id, bedId: id, date });
export const chargeSchema = z.object({ stayId: id, fromDate: date, ...charge });

export const bookingSchema = z.object({
  bedId: id,
  candidateId: optionalId,
  guestName: optionalText(200),
  fromDate: date,
  toDate: optionalDate,
});
/** Several beds picked in the search: `bedIds` lists them, `candidate_<id>` / `guest_<id>` say who. */
export const groupBookingSchema = z.preprocess(
  (raw) => {
    if (!raw || typeof raw !== 'object' || !('bedIds' in raw)) return raw;
    const form = raw as Record<string, unknown>;
    const bedIds = String(form.bedIds ?? '')
      .split(',')
      .filter(Boolean);
    return {
      fromDate: form.fromDate,
      toDate: form.toDate,
      items: bedIds.map((bedId) => ({ bedId, candidateId: form[`candidate_${bedId}`], guestName: form[`guest_${bedId}`] })),
    };
  },
  z.object({
    fromDate: date,
    toDate: optionalDate,
    items: z.array(z.object({ bedId: id, candidateId: optionalId, guestName: optionalText(200) })).max(100),
  }),
);
export const cancelBookingSchema = z.object({ id, reason: optionalText(500) });

export const blockSchema = z.object({ bedId: id, fromDate: date, toDate: optionalDate, reason: text(500) });
export const endBlockSchema = z.object({ id, date });

export const leaseSchema = z.object({
  propertyId: id,
  landlordName: text(200),
  landlordContact: optionalText(200),
  startDate: date,
  endDate: optionalDate,
  noticeDays: z.union([z.literal('').transform(() => null), z.coerce.number().int().min(0).max(365)]).optional(),
  monthly: amount,
  currency: z.enum(CURRENCIES),
  includes: optionalText(500),
  notes: optionalText(2000),
});

export const costSchema = z.object({
  propertyId: id,
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  category: z.enum(HOUSING_COST_CATEGORIES),
  amount,
  currency: z.enum(CURRENCIES),
  notes: optionalText(1000),
});

const optionalParam = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (Array.isArray(v) ? v[0] : v) || undefined, schema.optional()).catch(undefined);

/** Dashboard and search parameters from the URL; bad values are ignored. */
export const HOUSING_TABS = ['overview', 'search', 'money', 'events'] as const;
export type HousingTab = (typeof HOUSING_TABS)[number];

export const overviewParamsSchema = z.object({
  tab: optionalParam(z.enum(HOUSING_TABS)),
  date: optionalParam(date),
  days: optionalParam(
    z.coerce.number().refine((n) => (SOON_DAYS_CHOICES as readonly number[]).includes(n)),
  ),
  /** search: how many people, from which day, where */
  count: optionalParam(z.coerce.number().int().min(1).max(100)),
  from: optionalParam(date),
  to: optionalParam(date),
  location: optionalParam(id),
  kind: optionalParam(z.enum(HOUSING_UNIT_KINDS)),
  /** overview narrowing (names differ from the search ones) */
  inLocation: optionalParam(id),
  property: optionalParam(id),
  ownership: optionalParam(z.enum(HOUSING_OWNERSHIPS)),
  gender: optionalParam(z.enum(HOUSING_UNIT_KINDS)),
  status: optionalParam(z.enum(BED_STATUSES)),
  employer: optionalParam(id),
});

export const PROPERTY_TABS = ['plan', 'lease'] as const;
export const planParamsSchema = z.object({
  tab: optionalParam(z.enum(PROPERTY_TABS)),
  date: optionalParam(date),
  days: optionalParam(
    z.coerce.number().refine((n) => (SOON_DAYS_CHOICES as readonly number[]).includes(n)),
  ),
});

/** Timeline scales in months: one month by days, the longer ones by weeks. */
export const TIMELINE_MONTHS = [1, 3, 6, 12] as const;
export const timelineParamsSchema = z.object({
  from: optionalParam(date),
  months: optionalParam(
    z.coerce.number().refine((n) => (TIMELINE_MONTHS as readonly number[]).includes(n)),
  ),
  location: optionalParam(id),
  property: optionalParam(id),
});

export const AUDIT_ENTITIES = ['location', 'property', 'unit', 'bed', 'block', 'booking', 'stay', 'lease', 'cost'] as const;
export const auditParamsSchema = z.object({
  entity: optionalParam(z.enum(AUDIT_ENTITIES)),
  page: optionalParam(z.coerce.number().int().min(1).max(10000)),
});

export const chargesParamsSchema = z.object({
  month: optionalParam(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)),
});

/** An import file goes to a server action as text; Next.js takes up to 1 MB there by default. */
export const MAX_IMPORT_CHARS = 900_000;
