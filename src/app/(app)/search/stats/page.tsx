import { getTranslations } from 'next-intl/server';
import { searchRoom } from '@/features/search/guard';

export async function generateMetadata() {
  await searchRoom();
  const t = await getTranslations('search');
  return { title: `${t('tabs.stats')} — ${t('title')}` };
}

export default async function SearchStatsPage() {
  await searchRoom();
  return null;
}
