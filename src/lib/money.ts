/** Money is always an integer amount of minor units (bani / cents). */
export const CURRENCIES = ['MDL', 'EUR', 'USD'] as const;
export type Currency = (typeof CURRENCIES)[number];

const MONEY_PATTERN = /^(\d+)(?:[.,](\d{1,2}))?$/;

/**
 * Parses an amount typed by a person ("1 234,50", "1234.5") into minor units.
 * Spaces are thousand separators, "," or "." the decimal separator with at most
 * two digits after it. Returns null for empty, negative or malformed input.
 */
export function parseMoney(input: string): number | null {
  const compact = input.replace(/[\s  ]/g, '');
  const match = MONEY_PATTERN.exec(compact);
  if (!match) return null;
  const whole = Number(match[1]);
  const fraction = Number((match[2] ?? '').padEnd(2, '0'));
  const minor = whole * 100 + fraction;
  return Number.isSafeInteger(minor) ? minor : null;
}

/** Minor units as editable text ("1234.50"), the inverse of parseMoney. */
export function minorToInput(minor: number): string {
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
}

export function formatMoney(minor: number, currency: Currency, locale: string): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(minor / 100);
}

const RATE_PATTERN = /^(\d+)(?:[.,](\d{1,6}))?$/;

/** Parses an exchange rate ("19,5") into micro units (× 1 000 000); must be positive. */
export function parseRate(input: string): number | null {
  const match = RATE_PATTERN.exec(input.trim());
  if (!match) return null;
  const micro = Number(match[1]) * 1_000_000 + Number((match[2] ?? '').padEnd(6, '0'));
  return Number.isSafeInteger(micro) && micro > 0 ? micro : null;
}

/** Formats micro units as a plain decimal string without trailing zeros. */
export function formatRate(rateMicro: number): string {
  const whole = Math.floor(rateMicro / 1_000_000);
  const fraction = String(rateMicro % 1_000_000)
    .padStart(6, '0')
    .replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}

/** Converts minor units into the base currency; rateMicro is the rate × 1 000 000. */
export function toBase(minor: number, rateMicro: number): number {
  return Math.round((minor * rateMicro) / 1_000_000);
}

/** Share of an amount in basis points (10 % = 1000). */
export function percentOf(minor: number, bps: number): number {
  return Math.round((minor * bps) / 10_000);
}
