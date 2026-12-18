import { Download } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { buttonClass, PageHeader, Pagination } from '@/components/ui';
import { roomDb } from '@/lib/room';
import {
  PERIOD_REPORTS,
  isReportId,
  parseReportOptions,
  reportQuery,
  type ReportId,
  type ReportOptions,
} from '@/features/reports/filter';
import { InactiveSwitch } from '@/features/reports/InactiveSwitch';
import { PeriodFilter } from '@/features/reports/PeriodFilter';
import { ReportNav } from '@/features/reports/ReportNav';
import {
  CandidatesTables,
  CommissionTable,
  EmployersTable,
  ExpensesTables,
  FunnelTable,
  PaybackTable,
  RecruitingTables,
  SalesTable,
} from '@/features/reports/ReportTables';
import { recruitingReport, salesReport } from '@/features/reports/crmReports';
import {
  commissionReport,
  employersReport,
  expensesReport,
  funnelReport,
  paybackReport,
} from '@/features/reports/service';
import { candidatesReport } from '@/features/reports/candidatesReport';
import { getBaseCurrency } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';
import { paginate } from '@/lib/paginate';

export async function generateMetadata() {
  const t = await getTranslations('reports');
  return { title: t('title') };
}

export default async function ReportsPage({ searchParams }: PageProps<'/reports'>) {
  const db = await roomDb();
  await requireUser();
  const params = await searchParams;
  const tab = typeof params.tab === 'string' && isReportId(params.tab) ? params.tab : 'funnel';
  const range = parseReportOptions(params);
  const pageParam = Array.isArray(params.page) ? params.page[0] : params.page;
  const page = Number(pageParam) || 1;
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
      {(tab === 'payback' || tab === 'employers') && (
        <InactiveSwitch report={tab} includeInactive={range.includeInactive ?? false} />
      )}
      <Report tab={tab} range={range} page={page} baseCurrency={baseCurrency} />
    </>
  );
}

/**
 * Tables that grow with the number of people show one page; their totals rows
 * stay over all rows of the current choice. The CSV is never paginated.
 */
async function Report({
  tab,
  range,
  page,
  baseCurrency,
}: {
  tab: ReportId;
  range: ReportOptions;
  page: number;
  baseCurrency: Awaited<ReturnType<typeof getBaseCurrency>>;
}) {
  const db = await roomDb();
  const onlyActive = !range.includeInactive;
  const pager = (view: { page: number; pageCount: number; total: number }) => (
    <Pagination
      page={view.page}
      pageCount={view.pageCount}
      total={view.total}
      pathname="/reports"
      params={Object.fromEntries(new URLSearchParams(reportQuery(tab, range, true)))}
    />
  );
  switch (tab) {
    case 'funnel':
      return <FunnelTable report={await funnelReport(db)} />;
    case 'candidates':
      return <CandidatesTables report={await candidatesReport(db, range)} />;
    case 'expenses': {
      const report = await expensesReport(db, range);
      const view = paginate(report.byCandidate, page);
      return (
        <ExpensesTables report={{ ...report, byCandidate: view.rows }} baseCurrency={baseCurrency} pager={pager(view)} />
      );
    }
    case 'commission':
      return <CommissionTable report={await commissionReport(db, range)} baseCurrency={baseCurrency} />;
    case 'payback': {
      const report = await paybackReport(db, { onlyActive });
      const view = paginate(report.rows, page);
      return <PaybackTable report={{ ...report, rows: view.rows }} baseCurrency={baseCurrency} pager={pager(view)} />;
    }
    case 'employers': {
      const report = await employersReport(db, { onlyActive });
      const view = paginate(report.rows, page);
      return <EmployersTable report={{ ...report, rows: view.rows }} baseCurrency={baseCurrency} pager={pager(view)} />;
    }
    case 'sales':
      return <SalesTable report={await salesReport(db, range)} />;
    case 'recruiting':
      return <RecruitingTables report={await recruitingReport(db, range)} />;
  }
}
