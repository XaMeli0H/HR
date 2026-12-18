import { Phone } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/dates';
import { EmployerStatusBadge } from './EmployerStatus';
import type { SalesTaskEmployer, SalesTasks } from './tasks';

const GROUPS = ['contactToday', 'sendOffer', 'awaiting', 'callbackLater'] as const;

function EmployerRows({ rows, today, limit }: { rows: SalesTaskEmployer[]; today: string; limit: number }) {
  const t = useTranslations('employers.tasks');
  return (
    <ul className="divide-y text-sm">
      {rows.slice(0, limit).map((e) => (
        <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span className="min-w-0">
            <Link href={`/employers/${e.id}`} className="hover:text-accent font-medium">
              {e.name}
            </Link>
            {e.salesName && <span className="text-muted"> · {e.salesName}</span>}
          </span>
          <span className="flex items-center gap-2 whitespace-nowrap">
            {e.nextContactOn && (
              <span className={cn(e.nextContactOn < today ? 'text-danger font-medium' : 'text-muted')}>
                {e.nextContactOn < today ? t('overdue', { date: formatDate(e.nextContactOn) }) : formatDate(e.nextContactOn)}
              </span>
            )}
            {!e.nextContactOn && e.lastOfferOn && (
              <span className="text-muted">{t('offerSent', { date: formatDate(e.lastOfferOn) })}</span>
            )}
            {e.contactPhone && (
              <a
                href={`tel:${e.contactPhone.replace(/[^\d+]/g, '')}`}
                className="text-accent"
                aria-label={t('call', { phone: e.contactPhone })}
              >
                <Phone className="size-4" aria-hidden />
              </a>
            )}
            <EmployerStatusBadge status={e.status} />
          </span>
        </li>
      ))}
      {rows.length > limit && <li className="text-muted py-2">{t('more', { count: rows.length - limit })}</li>}
    </ul>
  );
}

/** Dashboard block: what the sales managers have to do today. Hidden when there is nothing. */
export function SalesTasksBlock({
  tasks,
  today,
  scope,
  limit,
}: {
  tasks: SalesTasks;
  today: string;
  scope: 'mine' | 'all';
  limit: number;
}) {
  const t = useTranslations('employers.tasks');
  const groups = GROUPS.filter((g) => tasks[g].length > 0);
  const total = GROUPS.reduce((n, g) => n + tasks[g].length, 0) + tasks.unassignedVacancies.length;
  return (
    <Card
      title={t('title', { count: total })}
      actions={
        <span className="flex gap-3 text-sm">
          {(['mine', 'all'] as const).map((s) =>
            s === scope ? (
              <span key={s} className="font-medium">
                {t(`scope.${s}`)}
              </span>
            ) : (
              <Link key={s} href={s === 'all' ? '/?tasks=all' : '/'} className="text-accent hover:underline">
                {t(`scope.${s}`)}
              </Link>
            ),
          )}
        </span>
      }
    >
      {total === 0 ? (
        <p className="text-muted text-sm">{t('empty')}</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {groups.map((g) => (
            <section key={g}>
              <h3 className="mb-1 text-sm font-semibold">
                {t(`groups.${g}`)} <span className="text-muted font-normal">({tasks[g].length})</span>
              </h3>
              <EmployerRows rows={tasks[g]} today={today} limit={limit} />
            </section>
          ))}
          {tasks.unassignedVacancies.length > 0 && (
            <section>
              <h3 className="mb-1 text-sm font-semibold">
                {t('groups.unassignedVacancies')}{' '}
                <span className="text-muted font-normal">({tasks.unassignedVacancies.length})</span>
              </h3>
              <ul className="divide-y text-sm">
                {tasks.unassignedVacancies.slice(0, limit).map((v) => (
                  <li key={v.id} className="py-2">
                    <Link href={`/vacancies/${v.id}`} className="hover:text-accent font-medium">
                      {v.title}
                    </Link>
                    <span className="text-muted"> · {v.employerName}</span>
                  </li>
                ))}
              </ul>
              <Link href="/vacancies?unassigned=1" className="text-accent mt-1 inline-block text-sm hover:underline">
                {t('allUnassigned')}
              </Link>
            </section>
          )}
        </div>
      )}
    </Card>
  );
}
