import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Badge, Table, Td, Th } from '@/components/ui';
import { formatPercent } from '@/features/placements/format';
import { formatDate, formatPeriod } from '@/lib/dates';
import { formatMoney, type Currency } from '@/lib/money';
import { AccrualActions } from './AccrualActions';
import type { AccrualListItem } from './service';

type Props = {
  rows: AccrualListItem[];
  baseCurrency: Currency;
  /** Today's date, the default "received on". */
  today: string;
  /** Candidate and vacancy columns, for the list across all candidates. */
  showCandidate?: boolean;
};

/** Accruals by month: base, percent, amount (with the base-currency amount when it differs), status. */
export function AccrualTable({ rows, baseCurrency, today, showCandidate }: Props) {
  const t = useTranslations('commission');
  const tp = useTranslations('placements');
  const locale = useLocale();
  const money = (minor: number, currency: Currency) => formatMoney(minor, currency, locale);

  return (
    <Table>
      <thead>
        <tr>
          <Th>{t('fields.period')}</Th>
          {showCandidate && <Th>{t('fields.candidate')}</Th>}
          {showCandidate && <Th>{t('fields.vacancy')}</Th>}
          <Th className="text-right">{t('fields.base')}</Th>
          <Th className="text-right">{t('fields.percent')}</Th>
          <Th className="text-right">{t('fields.amount')}</Th>
          <Th>{t('fields.status')}</Th>
          <Th>{t('fields.receivedAt')}</Th>
          <Th />
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <Td className="whitespace-nowrap">{formatPeriod(r.period)}</Td>
            {showCandidate && (
              <Td label={t('fields.candidate')} className="font-medium">
                <Link href={`/candidates/${r.candidateId}/work`} className="hover:text-accent">
                  {r.candidateName}
                </Link>
              </Td>
            )}
            {showCandidate && (
              <Td label={t('fields.vacancy')} className="text-muted">{tp('vacancyOption', { employer: r.employerName, title: r.vacancyTitle })}</Td>
            )}
            <Td label={t('fields.base')} className="text-right whitespace-nowrap">{money(r.baseMinor, r.currency)}</Td>
            <Td label={t('fields.percent')} className="text-right whitespace-nowrap">{formatPercent(r.commissionBps, locale)}</Td>
            <Td label={t('fields.amount')} className="text-right whitespace-nowrap">
              {money(r.amountMinor, r.currency)}
              {r.currency !== baseCurrency && (
                <span className="text-muted block text-xs">{money(r.baseAmountMinor, baseCurrency)}</span>
              )}
            </Td>
            <Td label={t('fields.status')}>
              <Badge tone={r.status === 'received' ? 'success' : 'warning'}>{t(`statuses.${r.status}`)}</Badge>
            </Td>
            <Td label={t('fields.receivedAt')} className="text-muted whitespace-nowrap">{r.receivedAt ? formatDate(r.receivedAt) : t('notSet')}</Td>
            <Td actions>
              <AccrualActions accrual={r} today={today} />
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
