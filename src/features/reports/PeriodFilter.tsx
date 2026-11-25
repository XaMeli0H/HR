import { useTranslations } from 'next-intl';
import { Button, Input } from '@/components/ui';
import type { ReportId } from './filter';

/** From / to dates of the expenses and commission reports as a GET form: the state lives in the URL. */
export function PeriodFilter({ report, from, to }: { report: ReportId; from?: string; to?: string }) {
  const t = useTranslations('reports.filters');
  return (
    <form method="get" action="/reports" className="mb-4 flex flex-wrap items-center gap-2">
      <input type="hidden" name="tab" value={report} />
      <Input type="date" name="from" defaultValue={from ?? ''} aria-label={t('from')} className="w-auto" />
      <Input type="date" name="to" defaultValue={to ?? ''} aria-label={t('to')} className="w-auto" />
      <Button type="submit" variant="secondary">
        {t('apply')}
      </Button>
    </form>
  );
}
