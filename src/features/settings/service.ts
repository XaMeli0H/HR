import { asc, eq } from 'drizzle-orm';
import type { Db } from '@/db';
import { currencyRates, settings, users } from '@/db/schema';
import { AppError } from '@/lib/action';
import { hashPassword, normalizeLogin, userColumns, type User } from '@/lib/auth';
import { CURRENCIES, type Currency } from '@/lib/money';

const BASE_CURRENCY_KEY = 'baseCurrency';
const DEFAULT_BASE_CURRENCY: Currency = 'MDL';
export const BASE_RATE_MICRO = 1_000_000;

export async function getBaseCurrency(db: Db): Promise<Currency> {
  const [row] = await db.select().from(settings).where(eq(settings.key, BASE_CURRENCY_KEY));
  const value = row?.value as Currency | undefined;
  return value && CURRENCIES.includes(value) ? value : DEFAULT_BASE_CURRENCY;
}

/**
 * Rates to the base currency × 1 000 000. The base currency is always
 * 1 000 000; a rate that was never entered is 0 (not set).
 */
export async function getRates(db: Db): Promise<Record<Currency, number>> {
  const base = await getBaseCurrency(db);
  const rows = await db.select().from(currencyRates);
  const rates = Object.fromEntries(CURRENCIES.map((c) => [c, 0])) as Record<Currency, number>;
  for (const row of rows) rates[row.currency] = row.rateMicro;
  rates[base] = BASE_RATE_MICRO;
  return rates;
}

export async function setRate(db: Db, currency: Currency, rateMicro: number): Promise<void> {
  if (currency === (await getBaseCurrency(db))) throw new AppError('settings.errors.baseRate');
  if (!Number.isSafeInteger(rateMicro) || rateMicro <= 0) {
    throw new AppError('settings.errors.rateInvalid');
  }
  await db
    .insert(currencyRates)
    .values({ currency, rateMicro })
    .onConflictDoUpdate({ target: currencyRates.currency, set: { rateMicro } });
}

/** Switching the base invalidates all stored rates, which referred to the old base. */
export async function setBaseCurrency(db: Db, currency: Currency): Promise<void> {
  if (currency === (await getBaseCurrency(db))) return;
  await db.batch([
    db
      .insert(settings)
      .values({ key: BASE_CURRENCY_KEY, value: currency })
      .onConflictDoUpdate({ target: settings.key, set: { value: currency } }),
    db.delete(currencyRates),
  ]);
}

export type UserListItem = User & { createdAt: number };

export async function listUsers(db: Db): Promise<UserListItem[]> {
  return db
    .select({ ...userColumns, createdAt: users.createdAt })
    .from(users)
    .orderBy(asc(users.name));
}

export async function hasUsers(db: Db): Promise<boolean> {
  const [row] = await db.select({ id: users.id }).from(users).limit(1);
  return row !== undefined;
}

export async function createUser(
  db: Db,
  input: { login: string; name: string; password: string },
): Promise<User> {
  const login = normalizeLogin(input.login);
  const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.login, login));
  if (taken) throw new AppError('settings.errors.loginTaken', 'login');
  const [user] = await db
    .insert(users)
    .values({ login, name: input.name.trim(), passwordHash: await hashPassword(input.password) })
    .returning(userColumns);
  return user;
}
