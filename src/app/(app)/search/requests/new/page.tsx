import { getTranslations } from 'next-intl/server';
import { searchRoom } from '@/features/search/guard';

export async function generateMetadata() {
  await searchRoom();
  const t = await getTranslations('search');
  return { title: `${t('tabs.requests')} — ${t('title')}` };
}

export default async function NewSearchRequestPage() {
  await searchRoom();
  return null;
}
