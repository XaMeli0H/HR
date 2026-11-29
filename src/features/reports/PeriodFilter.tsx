import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button, FilterToggle, Input } from '@/components/ui';
import type { ReportId } from './filter';

/** From / to dates of the expenses and commission reports as a GET form: the state lives in the URL. */
export function PeriodFilter({ report, from, to }: { report: ReportId; from?: string; to?: string }) {
  const t = useTranslations('reports.filters');
  return (
    <form method="get" action="/reports" className="mb-4 flex flex-wrap items-center gap-2">
      <input type="hidden" name="tab" value={report} />
      <FilterToggle activeCount={(from ? 1 : 0) + (to ? 1 : 0)}>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted">{t('from')}</span>
          <Input type="date" name="from" defaultValue={from ?? ''} className="sm:w-auto" />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted">{t('to')}</span>
          <Input type="date" name="to" defaultValue={to ?? ''} className="sm:w-auto" />
        </label>
        <Button type="submit" variant="secondary">
          {t('apply')}
        </Button>
        {(from || to) && (
          <Link href={`/reports?tab=${report}`} className="text-muted hover:text-fg text-sm">
            {t('reset')}
          </Link>
        )}
      </FilterToggle>
    </form>
  );
}
