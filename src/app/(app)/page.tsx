import Link from 'next/link';
import { getLocale, getNow, getTranslations } from 'next-intl/server';
import { Card, PageHeader } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { AttentionBlock } from '@/features/dashboard/AttentionBlock';
import { FollowUpBlock } from '@/features/dashboard/FollowUpBlock';
import { followUpList } from '@/features/dashboard/followUps';
import { attentionList, commissionForPeriod, expensesForMonth, stageCounts } from '@/features/dashboard/service';
import { ReminderTable } from '@/features/deadlines/ReminderTable';
import { listReminders } from '@/features/deadlines/reminders';
import { getBaseCurrency, getStaleDays } from '@/features/settings/service';
import { listStaleVacancies, STALE_VACANCY_DAYS } from '@/features/vacancies/pipeline';
import { StaleVacancies } from '@/features/vacancies/StaleVacancies';
import { SalesTasksBlock } from '@/features/employers/SalesTasksBlock';
import { salesTasks } from '@/features/employers/tasks';
import { requireUser } from '@/lib/auth';
import { monthOf, today } from '@/lib/dates';
import { formatMoney } from '@/lib/money';

export async function generateMetadata() {
  const t = await getTranslations('dashboard');
  return { title: t('title') };
}

/** Overdue reminders first, then at most this many upcoming ones. */
const UPCOMING_LIMIT = 10;
const ATTENTION_LIMIT = 10;
const HORIZON_DAYS = 30;

export default async function DashboardPage({ searchParams }: PageProps<'/'>) {
  const db = await roomDb();
  const user = await requireUser();
  const scope = (await searchParams).tasks === 'all' ? 'all' : 'mine';
  const todayDate = today();
  const month = monthOf(todayDate);
  const now = (await getNow()).getTime();
  // Open reminders are read once (no horizon): the "who waits longest" table needs overdue ones from long ago,
  // the nearest-deadlines block takes the 30-day window from the same list.
  const [t, locale, baseCurrency, counts, allReminders, expenses, commission, staleVacancies] = await Promise.all([
    getTranslations('dashboard'),
    getLocale(),
    getBaseCurrency(db),
    stageCounts(db),
    listReminders(db, { today: todayDate, horizonDays: null }),
    expensesForMonth(db, month),
    commissionForPeriod(db, month),
    listStaleVacancies(db, todayDate),
  ]);
  const staleDays = await getStaleDays(db);
  const tasks = await salesTasks(db, { today: todayDate, userId: scope === 'mine' ? user.id : undefined });
  const followUps = await followUpList(db, { now, today: todayDate, staleDays });
  const attention = await attentionList(db, { now, today: todayDate, limit: ATTENTION_LIMIT, reminders: allReminders });
  const reminders = allReminders.filter((r) => r.daysLeft <= HORIZON_DAYS);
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

      <SalesTasksBlock tasks={tasks} today={todayDate} scope={scope} limit={ATTENTION_LIMIT} />

      <AttentionBlock counts={counts} rows={attention} />

      <FollowUpBlock rows={followUps} staleDays={staleDays} limit={ATTENTION_LIMIT} />

      <StaleVacancies rows={staleVacancies} days={STALE_VACANCY_DAYS} limit={ATTENTION_LIMIT} />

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
