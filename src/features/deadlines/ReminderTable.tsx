import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Badge, Table, Td, Th } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/dates';
import { DeadlineRowActions } from './DeadlineRowActions';
import { reminderTitle } from './reminderTitle';
import type { Reminder } from './reminders';

/** A reminder is "soon" when this many days or fewer are left. */
export const SOON_DAYS = 7;

type Props = {
  reminders: readonly Reminder[];
  /** Column with the candidate's name (hidden on the card tab). */
  showCandidate?: boolean;
  /** Done / delete buttons for manual rows. */
  actions?: boolean;
};

/** Reminders as a table; overdue rows use the danger tone, those within 7 days the warning tone. */
export function ReminderTable({ reminders, showCandidate = true, actions = true }: Props) {
  const t = useTranslations();

  const titleOf = (r: Reminder) => reminderTitle(t, r);
  const hrefOf = (r: Reminder) =>
    r.source === 'document'
      ? `/candidates/${r.candidateId}/documents`
      : r.source === 'passport'
        ? `/candidates/${r.candidateId}/edit`
        : r.place
          ? `/housing/properties/${r.place.propertyId}`
          : null;

  return (
    <Table>
      <thead>
        <tr>
          <Th>{t('deadlines.fields.dueDate')}</Th>
          <Th>{t('deadlines.fields.title')}</Th>
          {showCandidate && <Th>{t('deadlines.fields.candidate')}</Th>}
          <Th>{t('deadlines.fields.source')}</Th>
          {actions && <Th />}
        </tr>
      </thead>
      <tbody>
        {reminders.map((r) => {
          const tone = r.overdue ? 'danger' : r.daysLeft <= SOON_DAYS ? 'warning' : null;
          const href = hrefOf(r);
          return (
            <tr key={`${r.source}-${r.id}`} className={cn(tone === 'danger' && 'bg-danger-soft', tone === 'warning' && 'bg-warning-soft')}>
              <Td className="whitespace-nowrap">
                <span className={cn('block', tone === 'danger' && 'text-danger font-medium', tone === 'warning' && 'text-warning font-medium')}>
                  {formatDate(r.dueDate)}
                  {r.dueTime && ` ${r.dueTime}`}
                </span>
                <span className="text-muted block text-xs">
                  {r.overdue ? t('deadlines.overdueBy', { days: -r.daysLeft }) : t('deadlines.daysLeft', { days: r.daysLeft })}
                </span>
              </Td>
              <Td label={t('deadlines.fields.title')} className="font-medium">
                {href ? (
                  <Link href={href} className="hover:text-accent">
                    {titleOf(r)}
                  </Link>
                ) : (
                  titleOf(r)
                )}
                {r.source === 'manual' && (r.assignedUserName || r.notes) && (
                  <span className="text-muted block text-xs font-normal">
                    {[r.assignedUserName && `${t('deadlines.fields.assignee')}: ${r.assignedUserName}`, r.notes]
                      .filter(Boolean)
                      .join('. ')}
                  </span>
                )}
              </Td>
              {showCandidate && (
                <Td label={t('deadlines.fields.candidate')}>
                  {r.candidateId !== null ? (
                    <Link href={`/candidates/${r.candidateId}`} className="hover:text-accent">
                      {r.candidateName}
                    </Link>
                  ) : r.guestName ? (
                    r.guestName
                  ) : (
                    <span className="text-muted">{t('deadlines.noCandidate')}</span>
                  )}
                </Td>
              )}
              <Td label={t('deadlines.fields.source')}>
                <Badge tone={r.source === 'manual' ? 'neutral' : 'accent'}>{t(`deadlines.sources.${r.source}`)}</Badge>
              </Td>
              {actions && (
                <Td actions>
                  {r.source === 'manual' && (
                    <div className="flex justify-end">
                      <DeadlineRowActions id={r.id} />
                    </div>
                  )}
                </Td>
              )}
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}
