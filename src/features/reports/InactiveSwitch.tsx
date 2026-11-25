import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui';
import type { ReportId } from './filter';

/**
 * The "include inactive" switch of the payback and employers reports as a GET
 * form (the state lives in the URL), with a line saying which rows are shown.
 */
export function InactiveSwitch({ report, includeInactive }: { report: Extract<ReportId, 'payback' | 'employers'>; includeInactive: boolean }) {
  const t = useTranslations('reports.inactive');
  return (
    <div className="mb-4 flex flex-col gap-2">
      <form method="get" action="/reports" className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="tab" value={report} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="inactive" value="1" defaultChecked={includeInactive} className="accent-accent size-4" />
          {/* On the employers tab the switch only concerns archived employers. */}
          {t(report === 'employers' ? 'labelEmployers' : 'label')}
        </label>
        <Button type="submit" variant="secondary" size="sm">
          {t('apply')}
        </Button>
      </form>
      <p className="text-muted text-sm">{t(`shown.${report}.${includeInactive ? 'on' : 'off'}`)}</p>
    </div>
  );
}
