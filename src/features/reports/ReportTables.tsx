import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Card, EmptyState, Table, Td, Th } from '@/components/ui';
import { formatPeriod } from '@/lib/dates';
import type { Currency } from '@/lib/money';
import { formatMoney } from '@/lib/money';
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
