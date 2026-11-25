import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button, Input, Select } from '@/components/ui';
import { ACCRUAL_STATUSES, type AccrualStatus } from '@/db/enums';

/** Month and status of the commission page as a plain GET form: the state lives in the URL. */
export function CommissionFilters({ period, status }: { period: string; status?: AccrualStatus }) {
  const t = useTranslations('commission');
  return (
    <form method="get" action="/commission" className="mb-4 flex flex-wrap items-center gap-2">
      <Input type="month" name="period" defaultValue={period} aria-label={t('filters.period')} className="w-auto" />
      <Select name="status" defaultValue={status ?? ''} aria-label={t('fields.status')} className="w-auto">
        <option value="">{t('filters.anyStatus')}</option>
        {ACCRUAL_STATUSES.map((s) => (
          <option key={s} value={s}>
            {t(`statuses.${s}`)}
          </option>
        ))}
      </Select>
      <Button type="submit" variant="secondary">
        <Search className="size-4" aria-hidden />
        {t('filters.apply')}
      </Button>
    </form>
  );
}
