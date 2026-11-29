import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button, FilterToggle, Select } from '@/components/ui';
import { REMINDER_SOURCES, type ReminderSource } from './reminders';
import { ALL_HORIZON, DEFAULT_HORIZON, HORIZONS, type Horizon } from './schema';

/** Horizon and source filters of the /deadlines page as a plain GET form. */
export function DeadlineFilters({ horizon, source }: { horizon: Horizon; source?: ReminderSource }) {
  const t = useTranslations('deadlines');
  return (
    <form method="get" action="/deadlines" className="mb-4 flex flex-wrap items-center gap-2">
      <FilterToggle activeCount={(horizon !== DEFAULT_HORIZON ? 1 : 0) + (source ? 1 : 0)}>
        <Select name="horizon" defaultValue={String(horizon)} aria-label={t('filters.horizon')} className="sm:w-auto">
          {HORIZONS.map((d) => (
            <option key={d} value={d}>
              {t('filters.within', { days: d })}
            </option>
          ))}
          <option value={ALL_HORIZON}>{t('filters.allDates')}</option>
        </Select>
        <Select name="source" defaultValue={source ?? ''} aria-label={t('fields.source')} className="sm:w-auto">
          <option value="">{t('filters.anySource')}</option>
          {REMINDER_SOURCES.map((s) => (
            <option key={s} value={s}>
              {t(`sources.${s}`)}
            </option>
          ))}
        </Select>
        <Button type="submit" variant="secondary">
          <Search className="size-4" aria-hidden />
          {t('filters.apply')}
        </Button>
      </FilterToggle>
    </form>
  );
}
