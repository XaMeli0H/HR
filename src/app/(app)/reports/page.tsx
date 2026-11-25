import { Download } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { buttonClass, PageHeader } from '@/components/ui';
import { db } from '@/db';
import { PERIOD_REPORTS, isReportId, parseRange, reportQuery, type ReportId } from '@/features/reports/filter';
import { PeriodFilter } from '@/features/reports/PeriodFilter';
import { ReportNav } from '@/features/reports/ReportNav';
import {
  CommissionTable,
  EmployersTable,
  ExpensesTables,
  FunnelTable,
  PaybackTable,
} from '@/features/reports/ReportTables';
import {
  commissionReport,
  employersReport,
  expensesReport,
  funnelReport,
  paybackReport,
} from '@/features/reports/service';
import { getBaseCurrency } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';

export async function generateMetadata() {
  const t = await getTranslations('reports');
  return { title: t('title') };
}

export default async function ReportsPage({ searchParams }: PageProps<'/reports'>) {
  await requireUser();
  const params = await searchParams;
  const tab = typeof params.tab === 'string' && isReportId(params.tab) ? params.tab : 'funnel';
  const range = parseRange(params);
  const [t, baseCurrency] = await Promise.all([getTranslations('reports'), getBaseCurrency(db)]);

  return (
    <>
      <PageHeader
        title={t('title')}
        actions={
          <a href={`/api/reports/${tab}${reportQuery(tab, range, false)}`} className={buttonClass('secondary')}>
            <Download className="size-4" aria-hidden />
            {t('download')}
          </a>
        }
      />
      <ReportNav current={tab} range={range} />
      {PERIOD_REPORTS.includes(tab) && <PeriodFilter report={tab} from={range.from} to={range.to} />}
      <Report tab={tab} range={range} baseCurrency={baseCurrency} />
    </>
  );
}

async function Report({
  tab,
  range,
  baseCurrency,
}: {
  tab: ReportId;
  range: { from?: string; to?: string };
  baseCurrency: Awaited<ReturnType<typeof getBaseCurrency>>;
}) {
  switch (tab) {
    case 'funnel':
      return <FunnelTable report={await funnelReport(db)} />;
    case 'expenses':
      return <ExpensesTables report={await expensesReport(db, range)} baseCurrency={baseCurrency} />;
    case 'commission':
      return <CommissionTable report={await commissionReport(db, range)} baseCurrency={baseCurrency} />;
    case 'payback':
      return <PaybackTable report={await paybackReport(db)} baseCurrency={baseCurrency} />;
    case 'employers':
      return <EmployersTable report={await employersReport(db)} baseCurrency={baseCurrency} />;
  }
}
