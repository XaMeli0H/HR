'use client';

import { TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { Button, buttonClass } from '@/components/ui';
import { StatusView } from './StatusView';

/** Localized fallback for an unexpected error: try again, or go back to the dashboard. */
export function ErrorView({ error, retry, standalone = false }: { error: unknown; retry: () => void; standalone?: boolean }) {
  const t = useTranslations('common.statusPages');
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = error instanceof Error && 'digest' in error ? String(error.digest) : null;
  return (
    <StatusView
      standalone={standalone}
      icon={<TriangleAlert className="text-danger size-8" aria-hidden />}
      title={t('errorTitle')}
      text={digest ? `${t('errorText')} ${t('errorCode', { code: digest })}` : t('errorText')}
      actions={
        <>
          <Button onClick={() => retry()}>{t('retry')}</Button>
          {/* A plain link: after an error the client router state may be stale. */}
          <Link href="/" className={buttonClass('secondary')}>
            {t('home')}
          </Link>
        </>
      }
    />
  );
}
