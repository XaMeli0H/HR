import { Search } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button, buttonClass, FilterToggle, Input, Select } from '@/components/ui';
import { RECRUITMENT_DIRECTIONS, VACANCY_STATUSES } from '@/db/enums';
import type { VacancyPageFilter } from './service';

type VacancyFiltersProps = {
  filter: VacancyPageFilter;
  employers: { id: number; name: string; archived: boolean }[];
  /** People to filter by who took the vacancy. */
  salesPeople: { id: number; name: string }[];
  /** People to filter by the responsible recruiter. */
  recruiters: { id: number; name: string }[];
  /** Vacancies of archived employers hidden by the switch; shown as a link to `showAllHref`. */
  hidden?: number;
  showAllHref?: string;
};

/** Search and filters as a plain GET form: the state lives in the URL. */
export function VacancyFilters({ filter, employers, salesPeople, recruiters, hidden = 0, showAllHref }: VacancyFiltersProps) {
  const t = useTranslations('vacancies');
  const active = Object.values(filter).some(Boolean);
  // Set controls behind the phone's "Filters" button (everything but the search field).
  const td = useTranslations('common.directions');
  const setCount = [filter.status, filter.employerId, filter.userId, filter.acceptedBy, filter.direction, filter.unassigned, filter.urgent, filter.from, filter.to, filter.includeArchived].filter(Boolean).length;
  return (
    <form method="get" action="/vacancies" className="mb-4 flex flex-wrap items-center gap-2">
      <Input
        type="search"
        name="q"
        defaultValue={filter.q ?? ''}
        placeholder={t('filters.qPlaceholder')}
        aria-label={t('filters.q')}
        className="min-w-0 flex-1 sm:w-64 sm:flex-none"
      />
      <FilterToggle activeCount={setCount}>
        <Select name="status" defaultValue={filter.status ?? ''} aria-label={t('fields.status')} className="sm:w-auto">
          <option value="">{t('filters.anyStatus')}</option>
          {VACANCY_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`statuses.${s}`)}
            </option>
          ))}
        </Select>
        <Select name="employerId" defaultValue={filter.employerId ?? ''} aria-label={t('fields.employer')} className="sm:w-56">
          <option value="">{t('filters.anyEmployer')}</option>
          {employers.map((e) => (
            <option key={e.id} value={e.id}>
              {e.archived ? t('archivedEmployer', { name: e.name }) : e.name}
            </option>
          ))}
        </Select>
        <Select name="acceptedBy" defaultValue={filter.acceptedBy ?? ''} aria-label={t('fields.acceptedByUserId')} className="sm:w-48">
          <option value="">{t('filters.anyAcceptedBy')}</option>
          {salesPeople.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </Select>
        <Select name="userId" defaultValue={filter.userId ?? ''} aria-label={t('fields.responsibleUserId')} className="sm:w-48">
          <option value="">{t('filters.anyResponsible')}</option>
          {recruiters.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </Select>
        <Select name="direction" defaultValue={filter.direction ?? ''} aria-label={t('fields.direction')} className="sm:w-auto">
          <option value="">{t('filters.anyDirection')}</option>
          {RECRUITMENT_DIRECTIONS.map((d) => (
            <option key={d} value={d}>
              {td(d)}
            </option>
          ))}
        </Select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="unassigned" value="1" defaultChecked={filter.unassigned} className="accent-accent size-4" />
          {t('filters.unassigned')}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="urgent" value="1" defaultChecked={filter.urgent} className="accent-accent size-4" />
          {t('filters.urgent')}
        </label>
        <label className="flex items-center gap-2 text-sm">
          {t('filters.openedFrom')}
          <Input type="date" name="from" defaultValue={filter.from ?? ''} className="sm:w-40" />
        </label>
        <label className="flex items-center gap-2 text-sm">
          {t('filters.openedTo')}
          <Input type="date" name="to" defaultValue={filter.to ?? ''} className="sm:w-40" />
        </label>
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
      </FilterToggle>
      {hidden > 0 && showAllHref && (
        <Link href={showAllHref} className="text-muted hover:text-fg text-sm underline-offset-2 hover:underline">
          {t('filters.hiddenArchived', { count: hidden })}
        </Link>
      )}
    </form>
  );
}
