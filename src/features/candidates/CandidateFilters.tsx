import { Search } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button, buttonClass, FilterToggle, Input, Select } from '@/components/ui';
import { CANDIDATE_STATUS_FILTERS } from '@/db/enums';
import { STAGES } from '@/lib/stages';
import { CountrySelect } from './CountrySelect';
import type { CandidatePageFilter } from './service';

/** The list's URL parameters as the filter form shows them. */
export type CandidateFilterParams = Omit<CandidatePageFilter, 'page' | 'stuckDays'> & { stuck?: '1'; followup?: '1' };
export type PickOption = { id: number; name: string };

/** Search and filters as a plain GET form: the state lives in the URL. */
export function CandidateFilters({
  filter,
  hidden = 0,
  showAllHref,
  people = [],
  finders = [],
  vacancies = [],
  employers = [],
}: {
  filter: CandidateFilterParams;
  /** recruiters responsible for candidates */
  people?: PickOption[];
  /** recruiters who find candidates */
  finders?: PickOption[];
  vacancies?: PickOption[];
  employers?: PickOption[];
  /** How many people the status choice hides; shown as a link to `showAllHref` (status "all"). */
  hidden?: number;
  showAllHref?: string;
}) {
  const t = useTranslations();
  const { status = 'active', sort, ...rest } = filter;
  const active = status !== 'active' || Boolean(sort) || Object.values(rest).some(Boolean);
  // Set controls behind the phone's "Filters" button (everything but the search field; the sort has no control here).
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
        <Select name="direction" defaultValue={filter.direction ?? ''} aria-label={t('candidates.filters.direction')} className="sm:w-auto">
          <option value="">{t('candidates.filters.anyDirection')}</option>
          <option value="local">{t('common.directions.local')}</option>
          <option value="foreign">{t('common.directions.foreign')}</option>
        </Select>
        <Select name="pipeline" defaultValue={filter.pipeline ?? ''} aria-label={t('candidates.filters.pipeline')} className="sm:w-auto">
          <option value="">{t('candidates.filters.anyPipeline')}</option>
          <option value="waiting">{t('candidates.filters.pipelines.waiting')}</option>
          <option value="ready">{t('candidates.filters.pipelines.ready')}</option>
        </Select>
        <Select
          name="responsible"
          defaultValue={filter.responsible ?? ''}
          aria-label={t('candidates.fields.responsibleUserId')}
          className="sm:w-auto sm:min-w-44"
        >
          <option value="">{t('candidates.filters.anyResponsible')}</option>
          <option value="none">{t('candidates.filters.noResponsible')}</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
        <Select
          name="attracted"
          defaultValue={filter.attracted ?? ''}
          aria-label={t('candidates.fields.attractedByUserId')}
          className="sm:w-auto sm:min-w-44"
        >
          <option value="">{t('candidates.filters.anyAttracted')}</option>
          <option value="none">{t('candidates.filters.noAttracted')}</option>
          {finders.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
        <Select name="vacancy" defaultValue={filter.vacancy ?? ''} aria-label={t('candidates.filters.vacancy')} className="sm:w-56">
          <option value="">{t('candidates.filters.anyVacancy')}</option>
          {vacancies.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </Select>
        <Select name="employer" defaultValue={filter.employer ?? ''} aria-label={t('candidates.filters.employer')} className="sm:w-48">
          <option value="">{t('candidates.filters.anyEmployer')}</option>
          {employers.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </Select>
        <label className="flex items-center gap-1.5 text-sm">
          {t('candidates.filters.addedFrom')}
          <Input type="date" name="addedFrom" defaultValue={filter.addedFrom ?? ''} className="sm:w-40" />
        </label>
        <label className="flex items-center gap-1.5 text-sm">
          {t('candidates.filters.addedTo')}
          <Input type="date" name="addedTo" defaultValue={filter.addedTo ?? ''} className="sm:w-40" />
        </label>
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" name="stuck" value="1" defaultChecked={filter.stuck === '1'} className="accent-accent size-4" />
          {t('candidates.filters.stuck')}
        </label>
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" name="followup" value="1" defaultChecked={filter.followup === '1'} className="accent-accent size-4" />
          {t('candidates.filters.followup')}
        </label>
        {sort && <input type="hidden" name="sort" value={sort} />}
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
