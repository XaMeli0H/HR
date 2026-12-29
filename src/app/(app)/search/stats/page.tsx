import { getNow, getTranslations } from 'next-intl/server';
import { searchRoom } from '@/features/search/guard';
import { searchStats } from '@/features/search/stats';
import { StatsRequests } from '@/features/search/StatsRequests';
import { StatsSources } from '@/features/search/StatsSources';
import { StatsLimitNotice, StatsSpend } from '@/features/search/StatsSpend';
import { StatsWeeks } from '@/features/search/StatsWeeks';

export async function generateMetadata() {
  await searchRoom();
  const t = await getTranslations('search');
  return { title: `${t('tabs.stats')} — ${t('title')}` };
}

export default async function SearchStatsPage() {
  const { db } = await searchRoom();
  const [t, clock] = await Promise.all([getTranslations('search.stats'), getNow()]);
  const { spend, requests, sources, weeks } = await searchStats(db, clock.getTime());

  return (
    <>
      <p className="text-muted mb-4 max-w-prose text-sm">{t('intro')}</p>
      {/* Money comes last on the page, but a limit that stops the sorting must not wait there. */}
      <StatsLimitNotice spend={spend} className="mb-4" />
      <div className="flex flex-col gap-4">
        <StatsWeeks weeks={weeks} />
        <StatsRequests requests={requests} />
        <StatsSources sources={sources} />
        <StatsSpend spend={spend} />
      </div>
    </>
  );
}
