import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui';
import { ForgotForm } from '@/features/auth/ForgotForm';
import { mailConfigured } from '@/lib/mail';

export async function generateMetadata() {
  const t = await getTranslations('auth.forgot');
  return { title: t('title') };
}

export default async function ForgotPage() {
  const t = await getTranslations('auth');
  return (
    <Card title={t('forgot.title')}>
      {mailConfigured() ? <ForgotForm /> : <p className="text-sm">{t('forgot.unavailable')}</p>}
      <p className="mt-4 text-center text-sm">
        <Link href="/login" className="text-accent underline">
          {t('forgot.back')}
        </Link>
      </p>
    </Card>
  );
}
