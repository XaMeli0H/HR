import type { Db } from '@/db';
import { CANDIDATE_STATUSES } from '@/db/enums';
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
  }
}
