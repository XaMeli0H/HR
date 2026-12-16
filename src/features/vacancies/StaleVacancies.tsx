import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui';
import { formatDate } from '@/lib/dates';
import type { StaleVacancy } from './pipeline';
import { VacancyStatusBadge } from './StatusBadge';

/** Reminder on the dashboard: vacancies open too long or past their search period. Hidden when none. */
export function StaleVacancies({ rows, days, limit }: { rows: StaleVacancy[]; days: number; limit: number }) {
  const t = useTranslations('vacancies.stale');
  if (rows.length === 0) return null;
  return (
    <Card title={t('title', { count: rows.length })}>
      <p className="text-muted mb-3 text-sm">{t('hint', { days })}</p>
      <ul className="divide-y text-sm">
        {rows.slice(0, limit).map((v) => (
          <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0">
              <Link href={`/vacancies/${v.id}`} className="hover:text-accent font-medium">
                {v.title}
              </Link>
              <span className="text-muted"> · {v.employerName}</span>
            </span>
            <span className="flex items-center gap-2 whitespace-nowrap">
              {v.overdueSince ? (
                <span className="text-danger">{t('overdue', { date: formatDate(v.overdueSince) })}</span>
              ) : (
                v.openDays !== null && <span className="text-warning">{t('openDays', { days: v.openDays })}</span>
              )}
              <VacancyStatusBadge status={v.status} />
            </span>
          </li>
        ))}
      </ul>
      {rows.length > limit && (
        <Link href="/vacancies" className="text-accent mt-2 inline-block text-sm hover:underline">
          {t('more', { count: rows.length - limit })}
        </Link>
      )}
    </Card>
  );
}
