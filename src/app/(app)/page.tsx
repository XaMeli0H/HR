import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { Card, PageHeader } from '@/components/ui';
import { db } from '@/db';
import { commissionForPeriod, expensesForMonth, stageCounts } from '@/features/dashboard/service';
import { ReminderTable } from '@/features/deadlines/ReminderTable';
import { listReminders } from '@/features/deadlines/reminders';
import { getBaseCurrency } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';
import { monthOf, today } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { STAGES } from '@/lib/stages';

export async function generateMetadata() {
  const t = await getTranslations('dashboard');
  return { title: t('title') };
}

/** Overdue reminders first, then at most this many upcoming ones. */
const UPCOMING_LIMIT = 10;
const HORIZON_DAYS = 30;

export default async function DashboardPage() {
  await requireUser();
  const todayDate = today();
  const month = monthOf(todayDate);
  const [t, ts, locale, baseCurrency, counts, reminders, expenses, commission] = await Promise.all([
    getTranslations('dashboard'),
    getTranslations('stages'),
    getLocale(),
    getBaseCurrency(db),
    stageCounts(db),
    listReminders(db, { today: todayDate, horizonDays: HORIZON_DAYS }),
    expensesForMonth(db, month),
    commissionForPeriod(db, month),
  ]);
  const [y, m] = month.split('-').map(Number);
  const monthLabel = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
  const money = (minor: number) => formatMoney(minor, baseCurrency, locale);
  const nearest = [
    ...reminders.filter((r) => r.overdue),
    ...reminders.filter((r) => !r.overdue).slice(0, UPCOMING_LIMIT),
  ];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('title')} />

      <Card title={t('stages.title')}>
        <ul className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {STAGES.map((stage) => (
            <li key={stage}>
              <Link
                href={`/candidates?stage=${stage}&status=active`}
                className="hover:bg-surface-hover flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
              >
                <span>{ts(stage)}</span>
                <span className="text-lg font-semibold">{counts[stage]}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title={t('expenses.title', { month: monthLabel })}>
          <p className="text-2xl font-semibold">{money(expenses)}</p>
          <Link href="/expenses" className="text-accent mt-2 inline-block text-sm hover:underline">
            {t('expenses.open')}
          </Link>
        </Card>
        <Card title={t('commission.title', { month: monthLabel })}>
          {/* Side by side while both fit, otherwise one under the other (large scale, narrow card). */}
          <dl className="flex flex-wrap gap-x-8 gap-y-4">
            <div className="min-w-0">
              <dt className="text-muted text-xs">{t('commission.accrued')}</dt>
              <dd className="text-2xl font-semibold whitespace-nowrap">{money(commission.accruedBaseMinor)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-muted text-xs">{t('commission.received')}</dt>
              <dd className="text-2xl font-semibold whitespace-nowrap">{money(commission.receivedBaseMinor)}</dd>
            </div>
          </dl>
          <Link href="/commission" className="text-accent mt-2 inline-block text-sm hover:underline">
            {t('commission.open')}
          </Link>
        </Card>
      </div>

      <Card
        title={t('reminders.title')}
        actions={
          <Link href="/deadlines" className="text-accent text-sm hover:underline">
            {t('reminders.all')}
          </Link>
        }
      >
        {nearest.length === 0 ? (
          <p className="text-muted text-sm">{t('reminders.empty')}</p>
        ) : (
          <ReminderTable reminders={nearest} actions={false} />
        )}
      </Card>
    </div>
  );
}
