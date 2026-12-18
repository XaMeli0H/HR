import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Card, EmptyState, Table, Td, Th } from '@/components/ui';
import { formatPeriod } from '@/lib/dates';
import type { Currency } from '@/lib/money';
import { formatMoney } from '@/lib/money';
import type { CandidatesCounts, CandidatesReport } from './candidatesReport';
import { conversion, type RecruitingReport, type SalesCounts, type SalesReport } from './crmReports';
import type { DirectionCounts } from '@/features/employers/crm';
import type {
  CommissionReport,
  EmployersReport,
  ExpensesReport,
  FunnelReport,
  PaybackReport,
} from './service';

type MoneyProps = { baseCurrency: Currency };
/** Pagination under a table whose rows are one page; the totals row covers every row. */
type PagerProps = { pager?: ReactNode };

function useMoney(baseCurrency: Currency) {
  const locale = useLocale();
  return (minor: number) => formatMoney(minor, baseCurrency, locale);
}

const num = 'text-right tabular-nums';
const totalRow = 'bg-surface font-semibold';

/** Sign decides the tone of a payback balance: negative is not paid back yet. */
function balanceTone(minor: number): string {
  return minor < 0 ? 'text-danger' : minor > 0 ? 'text-success' : '';
}

export function FunnelTable({ report }: { report: FunnelReport }) {
  const t = useTranslations();
  return (
    <div className="grid gap-4">
      <Card>
        <Table stack={false}>
          <thead>
            <tr>
              <Th>{t('reports.columns.stage')}</Th>
              <Th className="text-right">{t('reports.columns.active')}</Th>
              <Th className="text-right" title={t('reports.funnel.reachedHint')}>
                {t('reports.columns.reached')}
              </Th>
            </tr>
          </thead>
          <tbody>
            {report.stages.map((s) => (
              <tr key={s.stage}>
                <Td>{t(`stages.${s.stage}`)}</Td>
                <Td className={num}>{s.active}</Td>
                <Td className={num}>{s.reached}</Td>
              </tr>
            ))}
            <tr className={totalRow}>
              <Td>{t('reports.total')}</Td>
              <Td className={num}>{report.totals.active}</Td>
              <Td />
            </tr>
          </tbody>
        </Table>
      </Card>
      <Card title={t('reports.funnel.statusTotals')}>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {(Object.keys(report.byStatus) as (keyof typeof report.byStatus)[]).map((status) => (
            <div key={status}>
              <dt className="text-muted text-xs">{t(`candidates.statuses.${status}`)}</dt>
              <dd className="font-semibold tabular-nums">{report.byStatus[status]}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </div>
  );
}

export function ExpensesTables({ report, baseCurrency, pager }: { report: ExpensesReport } & MoneyProps & PagerProps) {
  const t = useTranslations();
  const money = useMoney(baseCurrency);
  if (report.totalBaseMinor === 0 && report.byCategory.length === 0) {
    return <Card><EmptyState title={t('reports.emptyPeriod')} /></Card>;
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title={t('reports.expenses.byCategory')}>
        <Table stack={false}>
          <tbody>
            {report.byCategory.map((c) => (
              <tr key={c.category}>
                <Td>{t(`expenses.categories.${c.category}`)}</Td>
                <Td className={num}>{money(c.baseMinor)}</Td>
              </tr>
            ))}
            <tr className={totalRow}>
              <Td>{t('reports.total')}</Td>
              <Td className={num}>{money(report.totalBaseMinor)}</Td>
            </tr>
          </tbody>
        </Table>
      </Card>
      <Card title={t('reports.expenses.byCandidate')}>
        <Table stack={false}>
          <tbody>
            {report.byCandidate.map((c) => (
              <tr key={c.candidateId}>
                <Td>{c.name}</Td>
                <Td className={num}>{money(c.baseMinor)}</Td>
              </tr>
            ))}
            <tr className={totalRow}>
              <Td>{t('reports.total')}</Td>
              <Td className={num}>{money(report.totalBaseMinor)}</Td>
            </tr>
          </tbody>
        </Table>
        {pager}
      </Card>
    </div>
  );
}

export function CommissionTable({ report, baseCurrency }: { report: CommissionReport } & MoneyProps) {
  const t = useTranslations();
  const money = useMoney(baseCurrency);
  if (report.rows.length === 0) return <Card><EmptyState title={t('reports.emptyPeriod')} /></Card>;
  return (
    <Card>
      <Table stack={false}>
        <thead>
          <tr>
            <Th>{t('reports.columns.period')}</Th>
            <Th className="text-right">{t('reports.columns.accrued')}</Th>
            <Th className="text-right">{t('reports.columns.received')}</Th>
          </tr>
        </thead>
        <tbody>
          {report.rows.map((r) => (
            <tr key={r.period}>
              <Td>{formatPeriod(r.period)}</Td>
              <Td className={num}>{money(r.accruedBaseMinor)}</Td>
              <Td className={num}>{money(r.receivedBaseMinor)}</Td>
            </tr>
          ))}
          <tr className={totalRow}>
            <Td>{t('reports.total')}</Td>
            <Td className={num}>{money(report.totals.accruedBaseMinor)}</Td>
            <Td className={num}>{money(report.totals.receivedBaseMinor)}</Td>
          </tr>
        </tbody>
      </Table>
    </Card>
  );
}

export function PaybackTable({ report, baseCurrency, pager }: { report: PaybackReport } & MoneyProps & PagerProps) {
  const t = useTranslations();
  const money = useMoney(baseCurrency);
  if (report.rows.length === 0) return <Card><EmptyState title={t('reports.empty')} /></Card>;
  const head = (key: string) => <Th className="text-right">{t(`reports.columns.${key}`)}</Th>;
  return (
    <Card>
      <p className="text-muted mb-3 text-sm">{t('reports.payback.hint')}</p>
      <Table>
        <thead>
          <tr>
            <Th>{t('reports.columns.candidate')}</Th>
            {head('expenses')}
            {head('reimbursed')}
            {head('accrued')}
            {head('received')}
            {head('balance')}
          </tr>
        </thead>
        <tbody>
          {report.rows.map((r) => (
            <tr key={r.candidateId}>
              <Td>{r.name}</Td>
              <Td label={t('reports.columns.expenses')} className={num}>{money(r.expensesBaseMinor)}</Td>
              <Td label={t('reports.columns.reimbursed')} className={num}>{money(r.reimbursedBaseMinor)}</Td>
              <Td label={t('reports.columns.accrued')} className={num}>{money(r.accruedBaseMinor)}</Td>
              <Td label={t('reports.columns.received')} className={num}>{money(r.receivedBaseMinor)}</Td>
              <Td label={t('reports.columns.balance')} className={`${num} font-medium ${balanceTone(r.balanceMinor)}`}>{money(r.balanceMinor)}</Td>
            </tr>
          ))}
          <tr className={totalRow}>
            <Td>{t('reports.total')}</Td>
            <Td label={t('reports.columns.expenses')} className={num}>{money(report.totals.expensesBaseMinor)}</Td>
            <Td label={t('reports.columns.reimbursed')} className={num}>{money(report.totals.reimbursedBaseMinor)}</Td>
            <Td label={t('reports.columns.accrued')} className={num}>{money(report.totals.accruedBaseMinor)}</Td>
            <Td label={t('reports.columns.received')} className={num}>{money(report.totals.receivedBaseMinor)}</Td>
            <Td label={t('reports.columns.balance')} className={`${num} ${balanceTone(report.totals.balanceMinor)}`}>{money(report.totals.balanceMinor)}</Td>
          </tr>
        </tbody>
      </Table>
      {pager}
    </Card>
  );
}

export function EmployersTable({ report, baseCurrency, pager }: { report: EmployersReport } & MoneyProps & PagerProps) {
  const t = useTranslations();
  const money = useMoney(baseCurrency);
  const { rows, totals } = report;
  if (rows.length === 0) return <Card><EmptyState title={t('reports.empty')} /></Card>;
  const head = (key: string) => <Th className="text-right">{t(`reports.columns.${key}`)}</Th>;
  return (
    <Card>
      <Table>
        <thead>
          <tr>
            <Th>{t('reports.columns.employer')}</Th>
            {head('openVacancies')}
            {head('workingPlacements')}
            {head('accrued')}
            {head('received')}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.employerId}>
              <Td>{r.name}</Td>
              <Td label={t('reports.columns.openVacancies')} className={num}>{r.openVacancies}</Td>
              <Td label={t('reports.columns.workingPlacements')} className={num}>{r.workingPlacements}</Td>
              <Td label={t('reports.columns.accrued')} className={num}>{money(r.accruedBaseMinor)}</Td>
              <Td label={t('reports.columns.received')} className={num}>{money(r.receivedBaseMinor)}</Td>
            </tr>
          ))}
          <tr className={totalRow}>
            <Td>{t('reports.total')}</Td>
            <Td label={t('reports.columns.openVacancies')} className={num}>{totals.openVacancies}</Td>
            <Td label={t('reports.columns.workingPlacements')} className={num}>{totals.workingPlacements}</Td>
            <Td label={t('reports.columns.accrued')} className={num}>{money(totals.accruedBaseMinor)}</Td>
            <Td label={t('reports.columns.received')} className={num}>{money(totals.receivedBaseMinor)}</Td>
          </tr>
        </tbody>
      </Table>
      {pager}
    </Card>
  );
}

export function CandidatesTables({ report }: { report: CandidatesReport }) {
  const t = useTranslations();
  const r = report;
  const counts = (x: CandidatesCounts) => (
    <>
      <Td className={num}>{x.total}</Td>
      <Td className={num}>{x.active}</Td>
      <Td className={num}>{x.approved}</Td>
      <Td className={num}>{x.hired}</Td>
      <Td className={num}>{x.rejected}</Td>
    </>
  );
  if (r.totals.total === 0) {
    return (
      <Card>
        <EmptyState title={t('reports.emptyPeriod')} />
      </Card>
    );
  }
  return (
    <div className="grid gap-4">
      <Card>
        <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
          {(['total', 'active', 'approved', 'hired', 'rejected'] as const).map((key) => (
            <div key={key}>
              <dt className="text-muted text-xs">{t(`reports.columns.${key}`)}</dt>
              <dd className="text-xl font-semibold tabular-nums">{r.totals[key]}</dd>
            </div>
          ))}
          <div>
            <dt className="text-muted text-xs" title={t('reports.candidates.avgDaysToWorkHint')}>
              {t('reports.candidates.avgDaysToWork')}
            </dt>
            <dd className="text-xl font-semibold tabular-nums">
              {r.avgDaysToWork === null ? '—' : t('reports.candidates.days', { count: r.avgDaysToWork })}
            </dd>
            {r.avgDaysToWork !== null && (
              <dd className="text-muted text-xs">{t('reports.candidates.reachedWork', { count: r.reachedWork })}</dd>
            )}
          </div>
        </dl>
      </Card>
      <Card title={t('reports.candidates.byRecruiter')}>
        <Table stack={false}>
          <thead>
            <tr>
              <Th>{t('reports.columns.recruiter')}</Th>
              <Th className="text-right">{t('reports.columns.total')}</Th>
              <Th className="text-right">{t('reports.columns.active')}</Th>
              <Th className="text-right">{t('reports.columns.approved')}</Th>
              <Th className="text-right">{t('reports.columns.hired')}</Th>
              <Th className="text-right">{t('reports.columns.rejected')}</Th>
            </tr>
          </thead>
          <tbody>
            {r.byRecruiter.map((row) => (
              <tr key={row.userId ?? 'none'}>
                <Td className={row.name ? undefined : 'text-muted'}>{row.name ?? t('reports.candidates.noRecruiter')}</Td>
                {counts(row)}
              </tr>
            ))}
            <tr className={totalRow}>
              <Td>{t('reports.total')}</Td>
              {counts(r.totals)}
            </tr>
          </tbody>
        </Table>
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        <Card title={t('reports.candidates.byStage')}>
          <Table stack={false}>
            <thead>
              <tr>
                <Th>{t('reports.columns.stage')}</Th>
                <Th className="text-right">{t('reports.columns.active')}</Th>
              </tr>
            </thead>
            <tbody>
              {r.byStage.map((s) => (
                <tr key={s.stage}>
                  <Td>{t(`stages.${s.stage}`)}</Td>
                  <Td className={num}>{s.active}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
        <Card title={t('reports.candidates.rejections')}>
          {r.rejections.length === 0 ? (
            <p className="text-muted text-sm">{t('reports.candidates.noRejections')}</p>
          ) : (
            <Table stack={false}>
              <thead>
                <tr>
                  <Th>{t('reports.columns.reason')}</Th>
                  <Th className="text-right">{t('reports.columns.rejected')}</Th>
                </tr>
              </thead>
              <tbody>
                {r.rejections.map((x) => (
                  <tr key={x.reason ?? 'none'}>
                    <Td>{x.reason ? t(`candidates.rejectionReasons.${x.reason}`) : t('reports.candidates.noReason')}</Td>
                    <Td className={num}>{x.count}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </div>
  );
}

const SALES_COLUMNS = ['newEmployers', 'calls', 'offers', 'interested', 'deals', 'vacancies'] as const;

/** Sales managers: contacts, offers, deals and conversion from the first contact to a client. */
export function SalesTable({ report }: { report: SalesReport }) {
  const t = useTranslations();
  if (report.rows.length === 0) {
    return (
      <Card>
        <EmptyState title={t('reports.emptyPeriod')} />
      </Card>
    );
  }
  const cells = (x: SalesCounts) => {
    const pct = conversion(x);
    return (
      <>
        {SALES_COLUMNS.map((key) => (
          <Td key={key} className={num}>
            {x[key]}
          </Td>
        ))}
        <Td className={num}>
          {pct === null ? '—' : `${pct}%`}
          {x.firstContacts > 0 && (
            <span className="text-muted ml-1 text-xs font-normal">
              ({x.converted}/{x.firstContacts})
            </span>
          )}
        </Td>
      </>
    );
  };
  return (
    <Card title={t('reports.sales.title')}>
      <p className="text-muted mb-3 text-sm">{t('reports.sales.hint')}</p>
      <Table stack={false}>
        <thead>
          <tr>
            <Th>{t('reports.columns.manager')}</Th>
            {SALES_COLUMNS.map((key) => (
              <Th key={key} className="text-right">
                {t(`reports.columns.${key}`)}
              </Th>
            ))}
            <Th className="text-right">{t('reports.columns.conversion')}</Th>
          </tr>
        </thead>
        <tbody>
          {report.rows.map((row) => (
            <tr key={row.userId ?? 'none'}>
              <Td>{row.name ?? <span className="text-muted">{t('reports.sales.noManager')}</span>}</Td>
              {cells(row)}
            </tr>
          ))}
          <tr className={totalRow}>
            <Td>{t('reports.total')}</Td>
            {cells(report.totals)}
          </tr>
        </tbody>
      </Table>
    </Card>
  );
}

const RECRUITING_COLUMNS = ['openVacancies', 'needed', 'found', 'presented', 'agreed', 'hired'] as const;

/** Recruiters and directions: vacancies taken in the period and what came of them. */
export function RecruitingTables({ report }: { report: RecruitingReport }) {
  const t = useTranslations();
  if (report.rows.length === 0) {
    return (
      <Card>
        <EmptyState title={t('reports.emptyPeriod')} />
      </Card>
    );
  }
  const cells = (x: DirectionCounts) => (
    <>
      <Td className={num}>{x.openVacancies + x.closedVacancies}</Td>
      {RECRUITING_COLUMNS.map((key) => (
        <Td key={key} className={num}>
          {x[key]}
        </Td>
      ))}
    </>
  );
  const head = (first: string) => (
    <thead>
      <tr>
        <Th>{first}</Th>
        <Th className="text-right">{t('reports.columns.vacancies')}</Th>
        {RECRUITING_COLUMNS.map((key) => (
          <Th key={key} className="text-right">
            {t(`reports.columns.${key === 'agreed' ? 'approved' : key}`)}
          </Th>
        ))}
      </tr>
    </thead>
  );
  const directions = (['local', 'foreign', 'unset'] as const).filter(
    (d) => d !== 'unset' || report.byDirection.unset.openVacancies + report.byDirection.unset.closedVacancies > 0,
  );
  return (
    <div className="grid gap-4">
      <Card title={t('reports.recruiting.byDirection')}>
        <p className="text-muted mb-3 text-sm">{t('reports.recruiting.hint')}</p>
        <Table stack={false}>
          {head(t('reports.columns.direction'))}
          <tbody>
            {directions.map((d) => (
              <tr key={d}>
                <Td>{d === 'unset' ? t('reports.recruiting.noDirection') : t(`common.directions.${d}`)}</Td>
                {cells(report.byDirection[d])}
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
      <Card title={t('reports.recruiting.byRecruiter')}>
        <Table stack={false}>
          {head(t('reports.columns.recruiter'))}
          <tbody>
            {report.rows.map((row) => (
              <tr key={row.userId ?? 'none'}>
                <Td>{row.name ?? <span className="text-muted">{t('reports.recruiting.noRecruiter')}</span>}</Td>
                {cells(row)}
              </tr>
            ))}
            <tr className={totalRow}>
              <Td>{t('reports.total')}</Td>
              {cells(report.totals)}
            </tr>
          </tbody>
        </Table>
      </Card>
    </div>
  );
}
