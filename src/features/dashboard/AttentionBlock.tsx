import { Users } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { buttonClass, Card, EmptyState, Table, Td, Th } from '@/components/ui';
import { countryName } from '@/features/candidates/countries';
import { StageStrip } from '@/features/candidates/StageStrip';
import { reminderTitle } from '@/features/deadlines/reminderTitle';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/dates';
import { STAGES, type Stage } from '@/lib/stages';
import { STAGE_DANGER_DAYS, STAGE_WARNING_DAYS, type AttentionRow } from './service';

const LAST_STAGE = STAGES[STAGES.length - 1];

/** Active candidates: a one-line bar of stages with counts, then who has been on their stage the longest. */
export function AttentionBlock({ counts, rows }: { counts: Record<Stage, number>; rows: AttentionRow[] }) {
  const t = useTranslations();
  const locale = useLocale();
  const total = STAGES.reduce((sum, s) => sum + counts[s], 0);

  return (
    <Card
      title={t('dashboard.attention.title')}
      actions={
        <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 text-sm">
          <span className="font-medium">{t('dashboard.attention.total', { count: total })}</span>
          <Link href="/candidates?status=active" className="text-accent hover:underline">
            {t('dashboard.attention.all')}
          </Link>
        </div>
      }
    >
      {total === 0 ? (
        <EmptyState
          icon={<Users className="size-8" aria-hidden />}
          title={t('dashboard.attention.empty')}
          action={
            <Link href="/candidates/new" className={buttonClass()}>
              {t('candidates.new')}
            </Link>
          }
        />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="relative overflow-x-auto">
            <ul className="flex min-w-max gap-1 sm:min-w-0">
              {STAGES.map((stage) => (
                <li key={stage} className="min-w-24 flex-1">
                  <Link
                    href={`/candidates?stage=${stage}&status=active`}
                    className={cn(
                      'hover:bg-surface-hover flex h-full flex-col items-center gap-1 rounded-md border px-2 py-2 text-center',
                      counts[stage] === 0 && 'text-muted',
                      stage === LAST_STAGE && counts[stage] > 0 && 'bg-success-soft text-success',
                    )}
                  >
                    <span className="text-xl font-semibold">{counts[stage]}</span>
                    <span className="text-xs">{t(`stages.${stage}`)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">{t('dashboard.attention.longest')}</h3>
            {rows.length === 0 ? (
              <p className="text-muted text-sm">{t('dashboard.attention.noneToWatch')}</p>
            ) : (
              <Table label={t('dashboard.attention.longest')}>
                <thead>
                  <tr>
                    <Th>{t('candidates.fields.name')}</Th>
                    <Th>{t('candidates.fields.stage')}</Th>
                    <Th>{t('candidates.fields.daysOnStage')}</Th>
                    <Th>{t('dashboard.attention.nextReminder')}</Th>
                    <Th>{t('candidates.fields.responsibleUserId')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.candidateId} className="hover:bg-surface-hover">
                      <Td className="font-medium">
                        <Link href={`/candidates/${r.candidateId}`} className="hover:text-accent">
                          {r.name}
                        </Link>
                        <span className="text-muted block text-xs font-normal">{countryName(r.country, locale)}</span>
                      </Td>
                      <Td>
                        <StageStrip stage={r.stage} />
                      </Td>
                      <Td
                        className={cn(
                          'whitespace-nowrap',
                          r.daysOnStage >= STAGE_DANGER_DAYS
                            ? 'text-danger font-medium'
                            : r.daysOnStage >= STAGE_WARNING_DAYS
                              ? 'text-warning font-medium'
                              : 'text-muted',
                        )}
                      >
                        {r.daysOnStage === 0
                          ? t('candidates.tracker.onStageToday')
                          : t('candidates.days', { count: r.daysOnStage })}
                      </Td>
                      <Td>
                        {r.nextReminder ? (
                          <span className={cn(r.nextReminder.overdue && 'text-danger')}>
                            <span className="whitespace-nowrap">{formatDate(r.nextReminder.dueDate)}</span>
                            <span className="block text-xs">{reminderTitle(t, r.nextReminder)}</span>
                          </span>
                        ) : (
                          <span className="text-muted">{t('candidates.notSet')}</span>
                        )}
                      </Td>
                      <Td className={cn(!r.responsibleName && 'text-muted')}>{r.responsibleName ?? t('candidates.notSet')}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
            <Link href="/candidates?status=active" className="text-accent self-start text-sm hover:underline">
              {t('dashboard.attention.allActive')}
            </Link>
          </section>
        </div>
      )}
    </Card>
  );
}
