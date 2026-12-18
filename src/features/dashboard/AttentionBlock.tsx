import { Users } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { buttonClass, Card, EmptyState, Table, Td, Th } from '@/components/ui';
import { countryName } from '@/features/candidates/countries';
import { daysOnStageText } from '@/features/candidates/tracker';
import { StageStrip } from '@/features/candidates/StageStrip';
import { reminderTitle } from '@/features/deadlines/reminderTitle';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/dates';
import { STAGES, type Stage } from '@/lib/stages';
import { STAGE_DANGER_DAYS, STAGE_WARNING_DAYS, type AttentionRow } from './service';

const LAST_STAGE = STAGES[STAGES.length - 1];

/** Active candidates: a one-line bar of stages with counts, then who has been on their stage the longest. */
export function AttentionBlock({
  counts,
  rows,
  showStages = true,
}: {
  counts: Record<Stage, number>;
  rows: AttentionRow[];
  /** The home panel already shows the stage counts, so it turns the bar off. */
  showStages?: boolean;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const total = STAGES.reduce((sum, s) => sum + counts[s], 0);

  return (
    <Card
      title={t('dashboard.attention.title')}
      actions={
        <span className="text-sm font-medium">{t('dashboard.attention.total', { count: total })}</span>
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
          {showStages && (
            <div className="relative overflow-x-auto">
              {/* A phone shows the stages as a 3 × 3 grid instead of a row to scroll. */}
              <ul className="grid grid-cols-3 gap-1 sm:flex">
                {STAGES.map((stage) => (
                  <li key={stage} className="sm:min-w-[4.25rem] sm:flex-1">
                    <Link
                      href={`/candidates?stage=${stage}&status=active`}
                      className={cn(
                        'hover:bg-surface-hover flex h-full flex-col items-center gap-0.5 rounded-md border px-1 py-1.5 text-center',
                        counts[stage] === 0 && 'text-muted',
                        stage === LAST_STAGE && counts[stage] > 0 && 'bg-success-soft text-success',
                    )}
                  >
                    <span className="text-base font-bold">{counts[stage]}</span>
                    <span className="text-[0.625rem] leading-tight break-words">{t(`stages.${stage}`)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          )}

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
                      <Td className="font-medium whitespace-nowrap">
                        <Link href={`/candidates/${r.candidateId}`} className="hover:text-accent">
                          {r.name}
                        </Link>
                        <span className="text-muted block text-xs font-normal">{countryName(r.country, locale)}</span>
                      </Td>
                      <Td label={t('candidates.fields.stage')}>
                        <StageStrip stage={r.stage} />
                      </Td>
                      <Td
                        label={t('candidates.fields.daysOnStage')}
                        className={cn(
                          'whitespace-nowrap',
                          r.daysOnStage >= STAGE_DANGER_DAYS
                            ? 'text-danger font-medium'
                            : r.daysOnStage >= STAGE_WARNING_DAYS
                              ? 'text-warning font-medium'
                              : 'text-muted',
                        )}
                      >
                        {daysOnStageText(t, r.daysOnStage)}
                      </Td>
                      <Td label={t('dashboard.attention.nextReminder')}>
                        {r.nextReminder ? (
                          <span className={cn(r.nextReminder.overdue && 'text-danger')}>
                            <span className="whitespace-nowrap">{formatDate(r.nextReminder.dueDate)}</span>
                            <span className="block text-xs">{reminderTitle(t, r.nextReminder)}</span>
                          </span>
                        ) : (
                          <span className="text-muted">{t('candidates.notSet')}</span>
                        )}
                      </Td>
                      <Td label={t('candidates.fields.responsibleUserId')} className={cn(!r.responsibleName && 'text-muted')}>{r.responsibleName ?? t('candidates.notSet')}</Td>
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
