import { Search } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button, buttonClass, FilterToggle, Input, Select } from '@/components/ui';
import { EXPENSE_CATEGORIES } from '@/db/enums';
import type { ExpenseFilter } from './service';

/** Filters of the all-expenses page as a plain GET form: the state lives in the URL. */
export function ExpenseFilters({ filter }: { filter: Omit<ExpenseFilter, 'candidateId'> }) {
  const t = useTranslations('expenses');
  const active = Object.values(filter).some(Boolean);
  // Set controls behind the phone's "Filters" button (everything but the search field).
  const setCount = [filter.category, filter.from, filter.to].filter(Boolean).length;
  return (
    <form method="get" action="/expenses" className="mb-4 flex flex-wrap items-center gap-2">
      <Input
        type="search"
        name="q"
        defaultValue={filter.q ?? ''}
        placeholder={t('filters.qPlaceholder')}
        aria-label={t('filters.q')}
        className="min-w-0 flex-1 sm:w-64 sm:flex-none"
      />
      <FilterToggle activeCount={setCount}>
        <Select name="category" defaultValue={filter.category ?? ''} aria-label={t('fields.category')} className="sm:w-auto">
          <option value="">{t('filters.anyCategory')}</option>
          {EXPENSE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {t(`categories.${c}`)}
            </option>
          ))}
        </Select>
        <Input type="date" name="from" defaultValue={filter.from ?? ''} aria-label={t('filters.from')} className="sm:w-auto" />
        <Input type="date" name="to" defaultValue={filter.to ?? ''} aria-label={t('filters.to')} className="sm:w-auto" />
        <Button type="submit" variant="secondary">
          <Search className="size-4" aria-hidden />
          {t('filters.apply')}
        </Button>
        {active && (
          <Link href="/expenses" className={buttonClass('ghost')}>
            {t('filters.reset')}
          </Link>
        )}
      </FilterToggle>
    </form>
  );
}
