import { Search } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button, buttonClass, Input, Select } from '@/components/ui';
import { CANDIDATE_STATUSES } from '@/db/schema';
import { STAGES } from '@/lib/stages';
import { CountrySelect } from './CountrySelect';
import type { CandidateFilter } from './service';

/** Search and filters as a plain GET form: the state lives in the URL. */
export function CandidateFilters({ filter }: { filter: CandidateFilter }) {
  const t = useTranslations();
  const active = Object.values(filter).some(Boolean);
  return (
    <form method="get" action="/candidates" className="mb-4 flex flex-wrap items-center gap-2">
      <Input
        type="search"
        name="q"
        defaultValue={filter.q ?? ''}
        placeholder={t('candidates.filters.qPlaceholder')}
        aria-label={t('candidates.filters.q')}
        className="w-64"
      />
      <Select name="stage" defaultValue={filter.stage ?? ''} aria-label={t('candidates.fields.stage')} className="w-auto">
        <option value="">{t('candidates.filters.anyStage')}</option>
        {STAGES.map((s) => (
          <option key={s} value={s}>
            {t(`stages.${s}`)}
          </option>
        ))}
      </Select>
      <Select
        name="status"
        defaultValue={filter.status ?? ''}
        aria-label={t('candidates.fields.status')}
        className="w-auto"
      >
        <option value="">{t('candidates.filters.anyStatus')}</option>
        {CANDIDATE_STATUSES.map((s) => (
          <option key={s} value={s}>
            {t(`candidates.statuses.${s}`)}
          </option>
        ))}
      </Select>
      <CountrySelect
        name="country"
        defaultValue={filter.country ?? ''}
        aria-label={t('candidates.fields.country')}
        emptyLabel={t('candidates.filters.anyCountry')}
        className="w-48"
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
    </form>
  );
}
