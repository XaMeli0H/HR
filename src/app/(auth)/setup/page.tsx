import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui';
import { db } from '@/db';
import { SetupForm } from '@/features/auth/SetupForm';
import { hasUsers } from '@/features/settings/service';

export async function generateMetadata() {
  const t = await getTranslations('auth.setup');
  return { title: t('title') };
}

/** Available only while there are no users at all. */
export default async function SetupPage() {
  if (await hasUsers(db)) redirect('/login');
  const t = await getTranslations('auth.setup');
  return (
    <Card title={t('title')}>
      <p className="text-muted mb-4 text-sm">{t('description')}</p>
      <SetupForm />
    </Card>
  );
}
