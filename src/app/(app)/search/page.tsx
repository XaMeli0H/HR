import { getTranslations } from 'next-intl/server';
import { searchRoom } from '@/features/search/guard';

export async function generateMetadata() {
  await searchRoom();
  const t = await getTranslations('search');
  return { title: t('title') };
}

export default async function SearchPage() {
  await searchRoom();
  return null;
}
