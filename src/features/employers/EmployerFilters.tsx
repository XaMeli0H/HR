import { Search } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button, buttonClass, Input } from '@/components/ui';

/** Search as a plain GET form: the state lives in the URL. */
export function EmployerFilters({ q }: { q?: string }) {
  const t = useTranslations('employers.filters');
  return (
    <form method="get" action="/employers" className="mb-4 flex flex-wrap items-center gap-2">
      <Input type="search" name="q" defaultValue={q ?? ''} placeholder={t('qPlaceholder')} aria-label={t('q')} className="w-64" />
      <Button type="submit" variant="secondary">
        <Search className="size-4" aria-hidden />
        {t('apply')}
      </Button>
      {q && (
        <Link href="/employers" className={buttonClass('ghost')}>
          {t('reset')}
        </Link>
      )}
    </form>
  );
}
