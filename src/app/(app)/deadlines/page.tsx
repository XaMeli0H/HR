import { CalendarClock } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Card, EmptyState, PageHeader } from '@/components/ui';
import { db } from '@/db';
import { listCandidates } from '@/features/candidates/service';
import { DeadlineFilters } from '@/features/deadlines/DeadlineFilters';
import { DeadlineFormButton } from '@/features/deadlines/DeadlineFormButton';
import { ReminderTable } from '@/features/deadlines/ReminderTable';
import { listReminders } from '@/features/deadlines/reminders';
import { deadlineFilterSchema } from '@/features/deadlines/schema';
import { listActiveUsers } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';
import { today } from '@/lib/dates';

export async function generateMetadata() {
  const t = await getTranslations('deadlines');
  return { title: t('title') };
}

export default async function DeadlinesPage({ searchParams }: PageProps<'/deadlines'>) {
  await requireUser();
  const { horizon, source } = deadlineFilterSchema.parse(await searchParams);
  const todayDate = today();
  const [t, all, active, users] = await Promise.all([
    getTranslations('deadlines'),
    listReminders(db, { today: todayDate, horizonDays: horizon }),
    listCandidates(db, { status: 'active' }),
    listActiveUsers(db),
  ]);
  const reminders = source ? all.filter((r) => r.source === source) : all;
  const candidates = active.map((c) => ({ id: c.id, name: `${c.firstName} ${c.lastName}` }));

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('summary', { count: reminders.length })}
        actions={<DeadlineFormButton today={todayDate} candidates={candidates} users={users} />}
      />
      <DeadlineFilters horizon={horizon} source={source} />
      <Card>
        {reminders.length === 0 ? (
          <EmptyState icon={<CalendarClock className="size-8" aria-hidden />} title={t('empty')} />
        ) : (
          <ReminderTable reminders={reminders} />
        )}
      </Card>
    </>
  );
}
