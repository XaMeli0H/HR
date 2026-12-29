import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Card, Table, Td, Th } from '@/components/ui';
import { cn } from '@/lib/cn';
import { STATS_WEEKS, type WeekStats } from './stats';
import { FEW_RATINGS, goodShare, shownWeeks, weekRange, type GoodShare } from './statsView';

/** Whether the sorting gets better: the share of the offered that people call good, by week. */
export function StatsWeeks({ weeks }: { weeks: WeekStats[] }) {
  const t = useTranslations('search.stats.weeks');
  const sources = useTranslations('search.sources');
  const locale = useLocale();
  const number = new Intl.NumberFormat(locale);
  const percent = new Intl.NumberFormat(locale, { style: 'percent' });
  const rows = shownWeeks(weeks).map((w) => ({
    ...w,
    fits: goodShare(w.fitsGood, w.fitsBad),
    maybe: goodShare(w.maybeGood, w.maybeBad),
  }));
  const anyFew = rows.some((w) => w.fits?.few || w.maybe?.few);

  const cell = (label: string, share: GoodShare | null) => (
    <Td label={label} className={cn('tabular-nums', share?.few && 'text-muted')}>
      {share
        ? t('share', { share: percent.format(share.percent / 100), good: share.good, total: share.total })
        : '—'}
    </Td>
  );

  return (
    <Card title={t('title')}>
      {rows.length === 0 ? (
        <>
          <p className="text-muted text-sm">{t('empty', { count: STATS_WEEKS })}</p>
          <p className="mt-2 text-sm">
            <Link href="/search" className="text-accent hover:underline">
              {sources('toFindings')}
            </Link>
          </p>
        </>
      ) : (
        <>
          <p className="text-muted mb-3 max-w-prose text-sm">{t('hint')}</p>
          <Table label={t('title')}>
            <thead>
              <tr>
                <Th>{t('week')}</Th>
                <Th>{t('fits')}</Th>
                <Th>{t('maybe')}</Th>
                <Th>{t('rescued')}</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => (
                <tr key={w.week} className="hover:bg-surface-hover">
                  <Td className="font-medium">{weekRange(w.week, locale)}</Td>
                  {cell(t('fits'), w.fits)}
                  {cell(t('maybe'), w.maybe)}
                  <Td label={t('rescued')} className="tabular-nums">
                    {number.format(w.rescued)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          {anyFew && <p className="text-muted mt-3 text-sm">{t('few', { count: FEW_RATINGS })}</p>}
        </>
      )}
    </Card>
  );
}
