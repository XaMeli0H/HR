const PERCENT_PATTERN = /^(\d{1,3})(?:[.,](\d{1,2}))?$/;

/**
 * Parses a percent typed by a person ("10", "12,5") into basis points
 * (10 % = 1000). At most two decimals, from 0 to 100. Returns null for empty,
 * negative, over-precise, out-of-range or malformed input.
 */
export function parsePercentToBps(input: string): number | null {
  const match = PERCENT_PATTERN.exec(input.replace(/[\s  ]/g, ''));
  if (!match) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return bps <= 10_000 ? bps : null;
}

/** Basis points as editable text ("12.5"), the inverse of parsePercentToBps. */
export function bpsToPercentInput(bps: number): string {
  const whole = Math.floor(bps / 100);
  const fraction = String(bps % 100)
    .padStart(2, '0')
    .replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}
