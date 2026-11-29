import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Table, Td, Th } from '@/components/ui';
import { formatMoney } from '@/lib/money';
import { bpsToPercentInput } from './percent';
import type { VacancyListItem } from './service';
import { VacancyStatusBadge } from './StatusBadge';

/** Vacancies as a table; the employer column is hidden on the employer's own card. */
export function VacancyTable({ vacancies, showEmployer = true }: { vacancies: VacancyListItem[]; showEmployer?: boolean }) {
  const t = useTranslations('vacancies');
  const locale = useLocale();
  return (
    <Table>
      <thead>
        <tr>
          <Th>{t('fields.title')}</Th>
          {showEmployer && <Th>{t('fields.employer')}</Th>}
          <Th>{t('fields.location')}</Th>
          <Th>{t('fields.headcount')}</Th>
          <Th>{t('fields.salary')}</Th>
          <Th>{t('fields.commission')}</Th>
          <Th>{t('fields.status')}</Th>
        </tr>
      </thead>
      <tbody>
        {vacancies.map((v) => (
          <tr key={v.id} className="hover:bg-surface-hover">
            <Td className="font-medium">
              <Link href={`/vacancies/${v.id}`} className="hover:text-accent">
                {v.title}
              </Link>
            </Td>
            {showEmployer && (
              <Td label={t('fields.employer')}>
                <Link href={`/employers/${v.employerId}`} className="hover:text-accent">
                  {v.employerArchived ? t('archivedEmployer', { name: v.employerName }) : v.employerName}
                </Link>
              </Td>
            )}
            <Td label={t('fields.location')} className="text-muted">{v.location ?? t('notSet')}</Td>
            <Td label={t('fields.headcount')}>{v.headcount}</Td>
            <Td label={t('fields.salary')}>{v.salaryMinor == null ? t('notSet') : formatMoney(v.salaryMinor, v.salaryCurrency, locale)}</Td>
            <Td label={t('fields.commission')}>{v.defaultCommissionBps == null ? t('notSet') : `${bpsToPercentInput(v.defaultCommissionBps)} %`}</Td>
            <Td label={t('fields.status')}>
              <VacancyStatusBadge status={v.status} />
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
