import { useLocale, useTranslations } from 'next-intl';
import { Card } from '@/components/ui';
import { cn } from '@/lib/cn';
import { LIMIT_WARN_SHARE, MICRO_PER_USD } from './const';
import { formatUsd, limitState, type LimitState } from './money';
import type { SearchSpend } from './stats';
import { isOverLimit, monthName, spendShare } from './statsView';

const NOTICE = { near: 'bg-warning-soft text-warning', reached: 'bg-danger-soft text-danger' } as const;
// The track is the light step of the fill's colour, so the state reads along the whole bar.
const METER: Record<LimitState, { track: string; fill: string }> = {
  ok: { track: 'bg-success-soft', fill: 'bg-success' },
  near: { track: 'bg-warning-soft', fill: 'bg-warning' },
  reached: { track: 'bg-danger-soft', fill: 'bg-danger' },
};
const STEPS = ['parse', 'screen', 'review'] as const;

/** The words for a limit that is close or used up; nothing otherwise. */
export function StatsLimitNotice({ spend, className }: { spend: SearchSpend; className?: string }) {
  const t = useTranslations('search.stats.spend');
  const locale = useLocale();
  const state = limitState(spend.total, spend.limitUsd);
  if (state === 'ok') return null;
  const share = new Intl.NumberFormat(locale, { style: 'percent' }).format(LIMIT_WARN_SHARE);
  return (
    <p className={cn('rounded-md px-3 py-2 text-sm', NOTICE[state], className)}>{t(state, { share })}</p>
  );
}

/** What the month's AI calls cost, against the limit, and what for. */
export function StatsSpend({ spend }: { spend: SearchSpend }) {
  const t = useTranslations('search.stats.spend');
  const words = useTranslations('search.words');
  const locale = useLocale();
  const { limitUsd, total } = spend;
  const spent = formatUsd(total, locale);
  const share = spendShare(total, limitUsd);
  const meter = METER[limitState(total, limitUsd)];
  const shareText =
    share === null
      ? ''
      : isOverLimit(total, limitUsd)
        ? t('over')
        : t('used', { share: new Intl.NumberFormat(locale, { style: 'percent' }).format(share / 100) });

  return (
    <Card title={t('title')}>
      <div className="flex max-w-md flex-col gap-3">
        <div>
          <p className="text-3xl font-bold wrap-anywhere">
            {limitUsd === null ? spent : t('ofLimit', { spent, limit: formatUsd(limitUsd * MICRO_PER_USD, locale) })}
          </p>
          <p className="text-muted text-sm">{monthName(spend.month, locale)}</p>
        </div>
        {share !== null && (
          <div>
            <div
              role="meter"
              aria-label={t('meter')}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={share}
              aria-valuetext={shareText}
              className={cn('h-2 w-full overflow-hidden rounded-full', meter.track)}
            >
              <div className={cn('h-full rounded-r', meter.fill)} style={{ width: `${share}%` }} />
            </div>
            <p className="text-muted mt-1 text-xs">{shareText}</p>
          </div>
        )}
        <StatsLimitNotice spend={spend} />
        <dl className="flex flex-col gap-1 text-sm">
          {STEPS.map((step) => (
            <div key={step} className="flex justify-between gap-3">
              <dt className="text-muted">{words(`steps.${step}`)}</dt>
              <dd className="tabular-nums">{formatUsd(spend[step], locale)}</dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="text-muted mt-3 max-w-prose text-sm">{t('note')}</p>
    </Card>
  );
}
