import type { Db } from '@/db';
import { CANDIDATE_STATUSES } from '@/db/enums';
import { candidatesReport } from './candidatesReport';
import { conversion, recruitingReport, salesReport } from './crmReports';
import { toCsv, type CsvCell } from './csv';
import type { ReportId, ReportOptions } from './filter';
import {
  commissionReport,
  employersReport,
  expensesReport,
  funnelReport,
  paybackReport,
} from './service';

/** Translator over the whole message tree: `t('reports.columns.name')`. */
export type Translate = (key: string) => string;

/**
 * CSV text of one report: localized headers, money as decimals with a comma in
 * the base currency. Never paginated; payback and employers follow the
 * "include inactive" switch exactly like the page.
 */
export async function reportCsv(db: Db, report: ReportId, range: ReportOptions, t: Translate): Promise<string> {
  const onlyActive = !range.includeInactive;
  const col = (key: string) => t(`reports.columns.${key}`);
  const total = t('reports.total');

  switch (report) {
    case 'funnel': {
      const { stages, byStatus, totals } = await funnelReport(db);
      return toCsv(
        [col('stage'), col('active'), col('reached')],
        [
          ...stages.map((s): CsvCell[] => [t(`stages.${s.stage}`), s.active, s.reached]),
          [total, totals.active, null],
          [t('reports.funnel.statusTotals'), null, null],
          ...CANDIDATE_STATUSES.map((status): CsvCell[] => [t(`candidates.statuses.${status}`), byStatus[status], null]),
        ],
      );
    }
    case 'candidates': {
      const r = await candidatesReport(db, range);
      const counts = (x: { total: number; active: number; approved: number; hired: number; rejected: number }): CsvCell[] => [
        x.total,
        x.active,
        x.approved,
        x.hired,
        x.rejected,
      ];
      const section = (key: string) => t(`reports.candidates.${key}`);
      return toCsv(
        [col('section'), col('name'), col('total'), col('active'), col('approved'), col('hired'), col('rejected')],
        [
          ...r.byRecruiter.map((row): CsvCell[] => [section('byRecruiter'), row.name ?? section('noRecruiter'), ...counts(row)]),
          [total, null, ...counts(r.totals)],
          ...r.byStage.map((s): CsvCell[] => [section('byStage'), t(`stages.${s.stage}`), null, s.active, null, null, null]),
          ...r.rejections.map((x): CsvCell[] => [
            section('rejections'),
            x.reason ? t(`candidates.rejectionReasons.${x.reason}`) : section('noReason'),
            null,
            null,
            null,
            null,
            x.count,
          ]),
          [section('avgDaysToWork'), r.avgDaysToWork, r.reachedWork, null, null, null, null],
        ],
      );
    }
    case 'expenses': {
      const r = await expensesReport(db, range);
      return toCsv(
        [col('section'), col('name'), col('amount')],
        [
          ...r.byCategory.map((c): CsvCell[] => [
            t('reports.expenses.byCategory'),
            t(`expenses.categories.${c.category}`),
            { money: c.baseMinor },
          ]),
          ...r.byCandidate.map((c): CsvCell[] => [t('reports.expenses.byCandidate'), c.name, { money: c.baseMinor }]),
          [total, null, { money: r.totalBaseMinor }],
        ],
      );
    }
    case 'commission': {
      const r = await commissionReport(db, range);
      return toCsv(
        [col('period'), col('accrued'), col('received')],
        [
          ...r.rows.map((row): CsvCell[] => [row.period, { money: row.accruedBaseMinor }, { money: row.receivedBaseMinor }]),
          [total, { money: r.totals.accruedBaseMinor }, { money: r.totals.receivedBaseMinor }],
        ],
      );
    }
    case 'payback': {
      const r = await paybackReport(db, { onlyActive });
      const money = (x: { expensesBaseMinor: number; reimbursedBaseMinor: number; accruedBaseMinor: number; receivedBaseMinor: number; balanceMinor: number }): CsvCell[] => [
        { money: x.expensesBaseMinor },
        { money: x.reimbursedBaseMinor },
        { money: x.accruedBaseMinor },
        { money: x.receivedBaseMinor },
        { money: x.balanceMinor },
      ];
      return toCsv(
        [col('candidate'), col('expenses'), col('reimbursed'), col('accrued'), col('received'), col('balance')],
        [...r.rows.map((row): CsvCell[] => [row.name, ...money(row)]), [total, ...money(r.totals)]],
      );
    }
    case 'employers': {
      const { rows, totals } = await employersReport(db, { onlyActive });
      return toCsv(
        [col('employer'), col('openVacancies'), col('workingPlacements'), col('accrued'), col('received')],
        [
          ...rows.map((row): CsvCell[] => [
            row.name,
            row.openVacancies,
            row.workingPlacements,
            { money: row.accruedBaseMinor },
            { money: row.receivedBaseMinor },
          ]),
          [
            total,
            totals.openVacancies,
            totals.workingPlacements,
            { money: totals.accruedBaseMinor },
            { money: totals.receivedBaseMinor },
          ],
        ],
      );
    }
    case 'sales': {
      const { rows, totals } = await salesReport(db, range);
      const cells = (x: Parameters<typeof conversion>[0]): CsvCell[] => [
        x.newEmployers,
        x.calls,
        x.offers,
        x.interested,
        x.deals,
        x.vacancies,
        x.firstContacts,
        x.converted,
        conversion(x),
      ];
      return toCsv(
        [
          col('manager'),
          col('newEmployers'),
          col('calls'),
          col('offers'),
          col('interested'),
          col('deals'),
          col('vacancies'),
          col('firstContacts'),
          col('converted'),
          col('conversion'),
        ],
        [
          ...rows.map((row): CsvCell[] => [row.name ?? t('reports.sales.noManager'), ...cells(row)]),
          [total, ...cells(totals)],
        ],
      );
    }
    case 'recruiting': {
      const r = await recruitingReport(db, range);
      type Counts = (typeof r.rows)[number] | typeof r.totals;
      const cells = (x: Omit<Counts, 'userId' | 'name' | 'vacancies'> & { vacancies?: number }): CsvCell[] => [
        x.vacancies ?? x.openVacancies + x.closedVacancies,
        x.openVacancies,
        x.needed,
        x.found,
        x.presented,
        x.agreed,
        x.hired,
      ];
      const section = (key: string) => t(`reports.recruiting.${key}`);
      return toCsv(
        [
          col('section'),
          col('name'),
          col('vacancies'),
          col('openVacancies'),
          col('needed'),
          col('found'),
          col('presented'),
          col('approved'),
          col('hired'),
        ],
        [
          ...r.rows.map((row): CsvCell[] => [section('byRecruiter'), row.name ?? section('noRecruiter'), ...cells(row)]),
          [total, null, ...cells(r.totals)],
          ...(['local', 'foreign', 'unset'] as const).map((d): CsvCell[] => [
            section('byDirection'),
            d === 'unset' ? section('noDirection') : t(`common.directions.${d}`),
            ...cells(r.byDirection[d]),
          ]),
        ],
      );
    }
  }
}
