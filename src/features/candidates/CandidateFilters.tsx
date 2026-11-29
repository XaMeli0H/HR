import { Search } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button, buttonClass, FilterToggle, Input, Select } from '@/components/ui';
import { CANDIDATE_STATUS_FILTERS } from '@/db/enums';
import { STAGES } from '@/lib/stages';
import { CountrySelect } from './CountrySelect';
import type { CandidatePageFilter } from './service';

/** Search and filters as a plain GET form: the state lives in the URL. */
export function CandidateFilters({
  filter,
  hidden = 0,
  showAllHref,
}: {
  filter: CandidatePageFilter;
  /** How many people the status choice hides; shown as a link to `showAllHref` (status "all"). */
  hidden?: number;
  showAllHref?: string;
}) {
  const t = useTranslations();
  const { status = 'active', ...rest } = filter;
  const active = status !== 'active' || Object.values(rest).some(Boolean);
  // Set controls behind the phone's "Filters" button (everything but the search field).
  const selectsSet = (status !== 'active' ? 1 : 0) + Object.entries(rest).filter(([k, v]) => k !== 'q' && v).length;
  return (
    <form method="get" action="/candidates" className="mb-4 flex flex-wrap items-center gap-2">
      <Input
        type="search"
        name="q"
        defaultValue={filter.q ?? ''}
        placeholder={t('candidates.filters.qPlaceholder')}
        aria-label={t('candidates.filters.q')}
        className="min-w-0 flex-1 sm:w-64 sm:flex-none"
      />
      <FilterToggle activeCount={selectsSet}>
        <Select name="stage" defaultValue={filter.stage ?? ''} aria-label={t('candidates.fields.stage')} className="sm:w-auto">
          <option value="">{t('candidates.filters.anyStage')}</option>
          {STAGES.map((s) => (
            <option key={s} value={s}>
              {t(`stages.${s}`)}
            </option>
          ))}
        </Select>
        <Select
          name="status"
          defaultValue={status}
          aria-label={t('candidates.fields.status')}
          className="sm:w-auto sm:min-w-44"
        >
          {CANDIDATE_STATUS_FILTERS.map((s) => (
            <option key={s} value={s}>
              {s === 'all' ? t('candidates.filters.anyStatus') : t(`candidates.statuses.${s}`)}
            </option>
          ))}
        </Select>
        <CountrySelect
          name="country"
          defaultValue={filter.country ?? ''}
          aria-label={t('candidates.fields.country')}
          emptyLabel={t('candidates.filters.anyCountry')}
          className="sm:w-48"
        />
        <Button type="submit" variant="secondary">
          <Search className="size-4" aria-hidden />
          {t('candidates.filters.apply')}
        </Button>
        {active && (
          <Link href="/candidates" className={buttonClass('ghost')}>
            {t('candidates.filters.reset')}
          </Link>
        )}
      </FilterToggle>
      {hidden > 0 && showAllHref && (
        <Link href={showAllHref} className="text-muted hover:text-fg text-sm underline-offset-2 hover:underline">
          {status === 'active'
            ? t('candidates.filters.hiddenInactive', { count: hidden })
            : t('candidates.filters.hiddenOther', { count: hidden })}
        </Link>
      )}
    </form>
  );
}
