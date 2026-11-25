import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui';
import { db } from '@/db';
import { LoginForm } from '@/features/auth/LoginForm';
import { hasUsers } from '@/features/settings/service';
import { getCurrentUser } from '@/lib/auth';

export async function generateMetadata() {
  const t = await getTranslations('auth.login');
  return { title: t('title') };
}

export default async function LoginPage() {
  if (!(await hasUsers(db))) redirect('/setup');
  if (await getCurrentUser()) redirect('/');
  const t = await getTranslations('auth.login');
  return (
    <Card title={t('title')}>
      <LoginForm />
    </Card>
  );
}
