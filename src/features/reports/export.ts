import type { Db } from '@/db';
import { csvMoney, toCsv, type CsvCell } from './csv';
import type { ReportId } from './filter';
import {
  commissionReport,
  employersReport,
  expensesReport,
  funnelReport,
  paybackReport,
  type DateRange,
} from './service';

/** Translator over the whole message tree: `t('reports.columns.name')`. */
export type Translate = (key: string) => string;

/** CSV text of one report: localized headers, money as plain decimals in the base currency. */
export async function reportCsv(db: Db, report: ReportId, range: DateRange, t: Translate): Promise<string> {
  const col = (key: string) => t(`reports.columns.${key}`);
  const total = t('reports.total');

  switch (report) {
    case 'funnel': {
      const { stages } = await funnelReport(db);
      return toCsv(
        [col('stage'), col('active'), col('reached')],
        [
          ...stages.map((s): CsvCell[] => [t(`stages.${s.stage}`), s.active, s.reached]),
          [total, stages.reduce((sum, s) => sum + s.active, 0), null],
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
            csvMoney(c.baseMinor),
          ]),
          ...r.byCandidate.map((c): CsvCell[] => [t('reports.expenses.byCandidate'), c.name, csvMoney(c.baseMinor)]),
          [total, null, csvMoney(r.totalBaseMinor)],
        ],
      );
    }
    case 'commission': {
      const r = await commissionReport(db, range);
      return toCsv(
        [col('period'), col('accrued'), col('received')],
        [
          ...r.rows.map((row): CsvCell[] => [row.period, csvMoney(row.accruedBaseMinor), csvMoney(row.receivedBaseMinor)]),
          [total, csvMoney(r.totals.accruedBaseMinor), csvMoney(r.totals.receivedBaseMinor)],
        ],
      );
    }
    case 'payback': {
      const r = await paybackReport(db);
      const money = (x: { expensesBaseMinor: number; reimbursedBaseMinor: number; accruedBaseMinor: number; receivedBaseMinor: number; balanceMinor: number }): CsvCell[] => [
        csvMoney(x.expensesBaseMinor),
        csvMoney(x.reimbursedBaseMinor),
        csvMoney(x.accruedBaseMinor),
        csvMoney(x.receivedBaseMinor),
        csvMoney(x.balanceMinor),
      ];
      return toCsv(
        [col('candidate'), col('expenses'), col('reimbursed'), col('accrued'), col('received'), col('balance')],
        [...r.rows.map((row): CsvCell[] => [row.name, ...money(row)]), [total, ...money(r.totals)]],
      );
    }
    case 'employers': {
      const rows = await employersReport(db);
      const sum = (pick: (row: (typeof rows)[number]) => number) => rows.reduce((acc, row) => acc + pick(row), 0);
      return toCsv(
        [col('employer'), col('openVacancies'), col('workingPlacements'), col('accrued'), col('received')],
        [
          ...rows.map((row): CsvCell[] => [
            row.name,
            row.openVacancies,
            row.workingPlacements,
            csvMoney(row.accruedBaseMinor),
            csvMoney(row.receivedBaseMinor),
          ]),
          [
            total,
            sum((r) => r.openVacancies),
            sum((r) => r.workingPlacements),
            csvMoney(sum((r) => r.accruedBaseMinor)),
            csvMoney(sum((r) => r.receivedBaseMinor)),
          ],
        ],
      );
    }
  }
}
