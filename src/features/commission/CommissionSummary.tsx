import { useLocale, useTranslations } from 'next-intl';
import { formatMoney, type Currency } from '@/lib/money';

/** Accrued (all rows, received included), received and still outstanding, in the base currency. */
export function CommissionSummary({
  accruedBaseMinor,
  receivedBaseMinor,
  baseCurrency,
}: {
  accruedBaseMinor: number;
  receivedBaseMinor: number;
  baseCurrency: Currency;
}) {
  const t = useTranslations('commission');
  const locale = useLocale();
  const items = [
    ['totalAccrued', accruedBaseMinor, ''],
    ['totalReceived', receivedBaseMinor, 'text-success'],
    ['totalOutstanding', accruedBaseMinor - receivedBaseMinor, 'text-warning'],
  ] as const;
  return (
    <dl className="grid gap-4 sm:grid-cols-3">
      {items.map(([key, minor, tone]) => (
        <div key={key}>
          <dt className="text-muted text-xs">{t(key)}</dt>
          <dd className={`font-semibold ${tone}`}>{formatMoney(minor, baseCurrency, locale)}</dd>
        </div>
      ))}
    </dl>
  );
}
