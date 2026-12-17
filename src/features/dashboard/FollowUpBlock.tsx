import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui';
import { StageStrip } from '@/features/candidates/StageStrip';
import { formatDate } from '@/lib/dates';
import type { FollowUpRow } from './followUps';

/** Reminder on the dashboard: candidates to contact (planned date has come, or nothing happened for too long). Hidden when none. */
export function FollowUpBlock({ rows, staleDays, limit }: { rows: FollowUpRow[]; staleDays: number; limit: number }) {
  const t = useTranslations('dashboard.followUp');
  if (rows.length === 0) return null;
  return (
    <Card title={t('title', { count: rows.length })}>
      <p className="text-muted mb-3 text-sm">{t('hint', { days: staleDays })}</p>
      <ul className="divide-y text-sm">
        {rows.slice(0, limit).map((r) => (
          <li key={r.candidateId} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="flex min-w-0 flex-wrap items-center gap-2">
              <Link href={`/candidates/${r.candidateId}`} className="hover:text-accent font-medium">
                {r.name}
              </Link>
              <StageStrip stage={r.stage} />
            </span>
            <span className="whitespace-nowrap">
              {r.reason === 'due' ? (
                <span className="text-danger">{t('due', { date: formatDate(r.nextContactOn!) })}</span>
              ) : (
                <span className="text-warning">{t('quiet', { days: r.quietDays })}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
      {rows.length > limit && (
        <Link href="/candidates?followup=1" className="text-accent mt-2 inline-block text-sm hover:underline">
          {t('more', { count: rows.length - limit })}
        </Link>
      )}
    </Card>
  );
}
