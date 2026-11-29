import { Search } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button, buttonClass, FilterToggle, Input } from '@/components/ui';

type EmployerFiltersProps = {
  q?: string;
  includeArchived: boolean;
  /** Archived employers hidden by the switch; shown as a link to `showAllHref`. */
  hidden?: number;
  showAllHref?: string;
};

/** Search and the "show archived" switch as a plain GET form: the state lives in the URL. */
export function EmployerFilters({ q, includeArchived, hidden = 0, showAllHref }: EmployerFiltersProps) {
  const t = useTranslations('employers.filters');
  return (
    <form method="get" action="/employers" className="mb-4 flex flex-wrap items-center gap-2">
      <Input
        type="search"
        name="q"
        defaultValue={q ?? ''}
        placeholder={t('qPlaceholder')}
        aria-label={t('q')}
        className="min-w-0 flex-1 sm:w-64 sm:flex-none"
      />
      <FilterToggle activeCount={includeArchived ? 1 : 0}>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="archived" value="1" defaultChecked={includeArchived} className="accent-accent size-4" />
          {t('includeArchived')}
        </label>
        <Button type="submit" variant="secondary">
          <Search className="size-4" aria-hidden />
          {t('apply')}
        </Button>
        {(q || includeArchived) && (
          <Link href="/employers" className={buttonClass('ghost')}>
            {t('reset')}
          </Link>
        )}
      </FilterToggle>
      {hidden > 0 && showAllHref && (
        <Link href={showAllHref} className="text-muted hover:text-fg text-sm underline-offset-2 hover:underline">
          {t('hiddenArchived', { count: hidden })}
        </Link>
      )}
    </form>
  );
}
