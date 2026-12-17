import { z } from 'zod';
import { CURRENCIES, parseRate } from '@/lib/money';

const password = z.string().min(8, 'auth.errors.passwordTooShort').max(256);
const id = z.coerce.number().int().positive();

export const userSchema = z.object({
  login: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(128),
  password,
});

export const setPasswordSchema = z.object({ id, password });
export const userIdSchema = z.object({ id });

export const baseCurrencySchema = z.object({ currency: z.enum(CURRENCIES) });

export const staleDaysSchema = z.object({ days: z.coerce.number().int().min(1).max(365) });

export const rateSchema = z.object({
  currency: z.enum(CURRENCIES),
  rate: z
    .string()
    .transform((value) => parseRate(value))
    .pipe(z.number({ message: 'settings.errors.rateInvalid' })),
});
