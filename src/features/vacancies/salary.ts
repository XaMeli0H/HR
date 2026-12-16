import type { SalaryBasis } from '@/db/enums';
import { formatMoney, type Currency } from '@/lib/money';

type SalaryFields = {
  salaryMinor: number | null;
  salaryMaxMinor: number | null;
  salaryCurrency: Currency;
  salaryBasis: SalaryBasis | null;
};

/**
 * `1 000 – 1 500 MDL NET`, `от 1 000 MDL`, `до 1 500 MDL`; null when no amount is set.
 * `labels` gives the words for "from", "to" and the basis in the reader's language.
 */
export function formatSalaryRange(
  v: SalaryFields,
  locale: string,
  labels: { from: (amount: string) => string; to: (amount: string) => string; basis: (b: SalaryBasis) => string },
): string | null {
  const min = v.salaryMinor == null ? null : formatMoney(v.salaryMinor, v.salaryCurrency, locale);
  const max = v.salaryMaxMinor == null ? null : formatMoney(v.salaryMaxMinor, v.salaryCurrency, locale);
  let text: string;
  if (min && max) text = v.salaryMinor === v.salaryMaxMinor ? min : `${min} – ${max}`;
  else if (min) text = labels.from(min);
  else if (max) text = labels.to(max);
  else return null;
  return v.salaryBasis ? `${text} ${labels.basis(v.salaryBasis)}` : text;
}
