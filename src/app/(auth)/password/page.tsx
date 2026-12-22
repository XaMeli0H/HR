import { getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui';
import { db } from '@/db';
import { PasswordForm } from '@/features/auth/PasswordForm';
import { findLink } from '@/features/settings/invites';

export async function generateMetadata() {
  const t = await getTranslations('auth.password');
  // The address holds the one-time link: it must not reach another site.
  return { title: t('title'), referrer: 'no-referrer' as const, robots: { index: false } };
}

/** Opening the link changes nothing (mail programs open links themselves); only the form uses it up. */
export default async function PasswordPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const [{ token }, t] = await Promise.all([searchParams, getTranslations('auth')]);
  const link = typeof token === 'string' ? await findLink(db, token) : null;
  return (
    <Card title={t('password.title')}>
      {link && typeof token === 'string' ? (
        <>
          <p className="text-muted mb-4 text-sm">{t('password.description', { name: link.name, room: link.roomName })}</p>
          <PasswordForm token={token} login={link.login} />
        </>
      ) : (
        <p className="text-sm">{t('errors.linkInvalid')}</p>
      )}
    </Card>
  );
}
