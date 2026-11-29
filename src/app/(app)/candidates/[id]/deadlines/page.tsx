import { CalendarClock } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Card, EmptyState, Table, Td, Th } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { loadCandidate } from '@/features/candidates/load';
import { DeadlineFormButton } from '@/features/deadlines/DeadlineFormButton';
import { DeadlineRowActions } from '@/features/deadlines/DeadlineRowActions';
import { ReminderTable } from '@/features/deadlines/ReminderTable';
import { listCandidateReminders } from '@/features/deadlines/reminders';
import { listDeadlines } from '@/features/deadlines/service';
import { listActiveUsers } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';
import { formatDate, today } from '@/lib/dates';

export default async function CandidateDeadlinesPage({ params }: PageProps<'/candidates/[id]/deadlines'>) {
  const db = await roomDb();
  await requireUser();
  const candidate = await loadCandidate((await params).id);
  const todayDate = today();
  const [t, reminders, all, users] = await Promise.all([
    getTranslations('deadlines'),
    listCandidateReminders(db, candidate.id, todayDate),
    listDeadlines(db, { candidateId: candidate.id, includeDone: true }),
    listActiveUsers(db),
  ]);
  const done = all.filter((d) => d.doneAt !== null).sort((a, b) => b.doneAt! - a.doneAt!);

  return (
    <div className="flex flex-col gap-4">
      <Card
        title={t('title')}
        actions={<DeadlineFormButton today={todayDate} candidateId={candidate.id} users={users.map(({ id, name }) => ({ id, name }))} />}
      >
        {reminders.length === 0 ? (
          <EmptyState icon={<CalendarClock className="size-8" aria-hidden />} title={t('emptyCandidate')} />
        ) : (
          <ReminderTable reminders={reminders} showCandidate={false} />
        )}
      </Card>

      {done.length > 0 && (
        <Card title={t('doneTitle')}>
          <Table>
            <thead>
              <tr>
                <Th>{t('fields.dueDate')}</Th>
                <Th>{t('fields.title')}</Th>
                <Th>{t('fields.assignee')}</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {done.map((d) => (
                <tr key={d.id}>
                  <Td className="text-muted whitespace-nowrap">{formatDate(d.dueDate)}</Td>
                  <Td label={t('fields.title')} className="text-muted">{d.title}</Td>
                  <Td label={t('fields.assignee')} className="text-muted">{d.assignedUserName}</Td>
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
    </div>
  );
}
