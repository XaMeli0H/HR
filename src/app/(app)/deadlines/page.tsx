import { CalendarClock } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Card, EmptyState, PageHeader, Table, Td, Th } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { listCandidateOptions } from '@/features/candidates/service';
import { DeadlineFilters } from '@/features/deadlines/DeadlineFilters';
import { DeadlineFormButton } from '@/features/deadlines/DeadlineFormButton';
import { DeadlineRowActions } from '@/features/deadlines/DeadlineRowActions';
import { ReminderTable } from '@/features/deadlines/ReminderTable';
import { listAllReminders } from '@/features/deadlines/reminders';
import { ALL_HORIZON, deadlineFilterSchema } from '@/features/deadlines/schema';
import { listDoneDeadlines } from '@/features/deadlines/service';
import { listActiveUsers } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';
import { formatDate, today } from '@/lib/dates';

export async function generateMetadata() {
  const t = await getTranslations('deadlines');
  return { title: t('title') };
}

export default async function DeadlinesPage({ searchParams }: PageProps<'/deadlines'>) {
  const db = await roomDb();
  await requireUser();
  const { horizon, source } = deadlineFilterSchema.parse(await searchParams);
  const todayDate = today();
  const [t, all, candidates, users, done] = await Promise.all([
    getTranslations('deadlines'),
    listAllReminders(db, todayDate),
    listCandidateOptions(db),
    listActiveUsers(db),
    listDoneDeadlines(db),
  ]);
  // Overdue items are shown whatever the horizon.
  const within = horizon === ALL_HORIZON ? all : all.filter((r) => r.daysLeft <= horizon);
  const reminders = source ? within.filter((r) => r.source === source) : within;

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('summary', { count: reminders.length })}
        actions={<DeadlineFormButton today={todayDate} candidates={candidates} users={users.map(({ id, name }) => ({ id, name }))} />}
      />
      <DeadlineFilters horizon={horizon} source={source} />
      <Card>
        {reminders.length === 0 ? (
          <EmptyState icon={<CalendarClock className="size-8" aria-hidden />} title={t('empty')} />
        ) : (
          <ReminderTable reminders={reminders} />
        )}
      </Card>
      {done.length > 0 && (
        <Card title={t('doneTitle')} className="mt-4">
          <p className="text-muted mb-3 text-sm">{t('doneHint')}</p>
          <Table>
            <thead>
              <tr>
                <Th>{t('fields.dueDate')}</Th>
                <Th>{t('fields.title')}</Th>
                <Th>{t('fields.candidate')}</Th>
                <Th>{t('fields.assignee')}</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {done.map((d) => (
                <tr key={d.id}>
                  <Td className="text-muted whitespace-nowrap">{formatDate(d.dueDate)}</Td>
                  <Td label={t('fields.title')} className="text-muted">{d.title}</Td>
                  <Td label={t('fields.candidate')} className="text-muted">
                    {d.candidateId === null ? (
                      t('noCandidate')
                    ) : (
                      <Link href={`/candidates/${d.candidateId}/deadlines`} className="hover:text-accent">
                        {d.candidateName}
                      </Link>
                    )}
                  </Td>
                  <Td label={t('fields.assignee')} className="text-muted">{d.assignedUserName ?? t('noAssignee')}</Td>
                  <Td actions>
                    <div className="flex justify-end">
                      <DeadlineRowActions id={d.id} done />
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
    </>
  );
}
