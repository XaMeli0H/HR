import { z } from 'zod';
import { CURRENCIES, parseRate } from '@/lib/money';

export const userSchema = z.object({
  login: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(128),
  password: z.string().min(8, 'auth.errors.passwordTooShort').max(256),
});

export const baseCurrencySchema = z.object({ currency: z.enum(CURRENCIES) });

export const rateSchema = z.object({
  currency: z.enum(CURRENCIES),
  rate: z
    .string()
    .transform((value) => parseRate(value))
    .pipe(z.number({ message: 'settings.errors.rateInvalid' })),
});
