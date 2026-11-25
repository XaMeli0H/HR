import { Search } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button, buttonClass, Input, Select } from '@/components/ui';
import { VACANCY_STATUSES } from '@/db/enums';
import type { VacancyPageFilter } from './service';

type VacancyFiltersProps = {
  filter: VacancyPageFilter;
  employers: { id: number; name: string; archived: boolean }[];
  /** Vacancies of archived employers hidden by the switch; shown as a link to `showAllHref`. */
  hidden?: number;
  showAllHref?: string;
};

/** Search and filters as a plain GET form: the state lives in the URL. */
export function VacancyFilters({ filter, employers, hidden = 0, showAllHref }: VacancyFiltersProps) {
  const t = useTranslations('vacancies');
  const active = Object.values(filter).some(Boolean);
  return (
    <form method="get" action="/vacancies" className="mb-4 flex flex-wrap items-center gap-2">
      <Input
        type="search"
        name="q"
        defaultValue={filter.q ?? ''}
        placeholder={t('filters.qPlaceholder')}
        aria-label={t('filters.q')}
        className="w-64"
      />
      <Select name="status" defaultValue={filter.status ?? ''} aria-label={t('fields.status')} className="w-auto">
        <option value="">{t('filters.anyStatus')}</option>
        {VACANCY_STATUSES.map((s) => (
          <option key={s} value={s}>
            {t(`statuses.${s}`)}
          </option>
        ))}
      </Select>
      <Select name="employerId" defaultValue={filter.employerId ?? ''} aria-label={t('fields.employer')} className="w-56">
        <option value="">{t('filters.anyEmployer')}</option>
        {employers.map((e) => (
          <option key={e.id} value={e.id}>
            {e.archived ? t('archivedEmployer', { name: e.name }) : e.name}
          </option>
        ))}
      </Select>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="archived"
          value="1"
          defaultChecked={filter.includeArchived}
          className="accent-accent size-4"
        />
        {t('filters.includeArchived')}
      </label>
      <Button type="submit" variant="secondary">
        <Search className="size-4" aria-hidden />
        {t('filters.apply')}
      </Button>
      {active && (
        <Link href="/vacancies" className={buttonClass('ghost')}>
          {t('filters.reset')}
        </Link>
      )}
      {hidden > 0 && showAllHref && (
        <Link href={showAllHref} className="text-muted hover:text-fg text-sm underline-offset-2 hover:underline">
          {t('filters.hiddenArchived', { count: hidden })}
        </Link>
      )}
    </form>
  );
}
