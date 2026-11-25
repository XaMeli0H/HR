import { Search } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button, buttonClass, Input, Select } from '@/components/ui';
import { VACANCY_STATUSES } from '@/db/enums';
import type { VacancyFilter } from './service';

type VacancyFiltersProps = { filter: VacancyFilter; employers: { id: number; name: string }[] };

/** Search and filters as a plain GET form: the state lives in the URL. */
export function VacancyFilters({ filter, employers }: VacancyFiltersProps) {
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
            {e.name}
          </option>
        ))}
      </Select>
      <Button type="submit" variant="secondary">
        <Search className="size-4" aria-hidden />
        {t('filters.apply')}
      </Button>
      {active && (
        <Link href="/vacancies" className={buttonClass('ghost')}>
          {t('filters.reset')}
        </Link>
      )}
    </form>
  );
}
