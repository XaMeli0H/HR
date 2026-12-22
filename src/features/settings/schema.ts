import { z } from 'zod';
import { CURRENCIES, parseRate } from '@/lib/money';

const password = z.string().min(8, 'auth.errors.passwordTooShort').max(256);
const id = z.coerce.number().int().positive();

/** A ticked checkbox sends a value, an empty one sends nothing; plain objects send booleans. */
const checkbox = z.preprocess((v) => v === true || v === '1', z.boolean());

export const userSchema = z.object({
  login: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(128),
  password,
  isSales: checkbox.optional(),
  isRecruiter: checkbox.optional(),
});

/** An invited person signs in with their e-mail address. */
export const email = z.string().trim().toLowerCase().max(254).pipe(z.email('settings.errors.emailInvalid'));

export const inviteSchema = z.object({
  name: z.string().trim().min(1).max(128),
  email,
  isSales: checkbox.optional(),
  isRecruiter: checkbox.optional(),
});
export const ownerSchema = z.object({ id, isOwner: z.boolean() });

export const setPasswordSchema = z.object({ id, password });
export const userIdSchema = z.object({ id });
export const dutiesSchema = z.object({ id, isSales: z.boolean(), isRecruiter: z.boolean() });

export const baseCurrencySchema = z.object({ currency: z.enum(CURRENCIES) });

export const staleDaysSchema = z.object({ days: z.coerce.number().int().min(1).max(365) });

export const rateSchema = z.object({
  currency: z.enum(CURRENCIES),
  rate: z
    .string()
    .transform((value) => parseRate(value))
    .pipe(z.number({ message: 'settings.errors.rateInvalid' })),
});
