import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import { requireUser } from '@/lib/auth';

export async function generateMetadata() {
  const t = await getTranslations('dashboard');
  return { title: t('title') };
}

export default async function DashboardPage() {
  await requireUser();
  const t = await getTranslations('dashboard');
  return <PageHeader title={t('title')} />;
}
