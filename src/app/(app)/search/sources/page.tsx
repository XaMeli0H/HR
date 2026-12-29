import { getTranslations } from 'next-intl/server';
import { searchRoom } from '@/features/search/guard';
import { PasteForm } from '@/features/search/PasteForm';
import { activeRequests } from '@/features/search/requests';
import { SourcesTable } from '@/features/search/SourcesTable';
import { sourceStats } from '@/features/search/stats';

export async function generateMetadata() {
  await searchRoom();
  const t = await getTranslations('search');
  return { title: `${t('tabs.sources')} — ${t('title')}` };
}

export default async function SearchSourcesPage() {
  const { db, user } = await searchRoom();
  const [t, sources, active] = await Promise.all([getTranslations('search.sources'), sourceStats(db), activeRequests(db)]);

  return (
    <>
      <p className="text-muted mb-4 text-sm">{t('intro')}</p>
      <div className="flex flex-col gap-4">
        <PasteForm hasActive={active.length > 0} roomId={db.roomId} userId={user.id} />
        <SourcesTable sources={sources} />
      </div>
    </>
  );
}
