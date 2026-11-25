import { SearchX } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { buttonClass } from '@/components/ui';
import { StatusView } from './StatusView';

/** Localized "page not found" with a link back to the dashboard. */
export async function NotFoundView({ standalone = false }: { standalone?: boolean }) {
  const t = await getTranslations('common.statusPages');
  return (
    <StatusView
      standalone={standalone}
      icon={<SearchX className="size-8" aria-hidden />}
      title={t('notFoundTitle')}
      text={t('notFoundText')}
      actions={
        <Link href="/" className={buttonClass('primary')}>
          {t('home')}
        </Link>
      }
    />
  );
}
