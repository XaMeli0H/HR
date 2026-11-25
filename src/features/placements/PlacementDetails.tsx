import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { formatDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { formatPercent } from './format';
import type { PlacementListItem } from './service';
import { PlacementStatusBadge } from './StatusBadge';

/** The terms and dates of a placement as a definition list. */
export function PlacementDetails({ placement: p }: { placement: PlacementListItem }) {
  const t = useTranslations('placements');
  const locale = useLocale();
  const rows: [string, ReactNode][] = [
    [
      'vacancy',
      <Link key="vacancy" href={`/vacancies/${p.vacancyId}`} className="hover:text-accent">
        {t('vacancyOption', { employer: p.employerName, title: p.vacancyTitle })}
      </Link>,
    ],
    ['status', <PlacementStatusBadge key="status" status={p.status} />],
    ['salary', formatMoney(p.salaryMinor, p.currency, locale)],
    ['commission', formatPercent(p.commissionBps, locale)],
    ['commissionMonths', p.commissionMonths == null ? t('noTerm') : t('months', { count: p.commissionMonths })],
    ['agreedAt', formatDate(p.agreedAt)],
    ['startDate', p.startDate && formatDate(p.startDate)],
    ['endDate', p.endDate && formatDate(p.endDate)],
    ['notes', p.notes],
  ];
  return (
    <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-2 text-sm">
      {rows.map(([field, value]) => (
        <div key={field} className="contents">
          <dt className="text-muted">{t(`fields.${field}`)}</dt>
          <dd className="break-words whitespace-pre-wrap">{value ?? t('notSet')}</dd>
        </div>
      ))}
    </dl>
  );
}
