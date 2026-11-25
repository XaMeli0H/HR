/** Basis points as a localized percent with up to two decimals (1250 → "12,5 %"). */
export function formatPercent(bps: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(bps / 10_000);
}
