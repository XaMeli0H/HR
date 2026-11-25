export const REPORT_IDS = ['funnel', 'expenses', 'commission', 'payback', 'employers'] as const;
export type ReportId = (typeof REPORT_IDS)[number];

/** Reports that can be narrowed to a period. */
export const PERIOD_REPORTS: readonly ReportId[] = ['expenses', 'commission'];

export function isReportId(value: string): value is ReportId {
  return (REPORT_IDS as readonly string[]).includes(value);
}

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function dateOf(value: string | string[] | undefined): string | undefined {
  const text = Array.isArray(value) ? value[0] : value;
  return text && DATE.test(text) ? text : undefined;
}

/** `from` / `to` from a query string; anything that is not `YYYY-MM-DD` is ignored. */
export function parseRange(params: Record<string, string | string[] | undefined>): { from?: string; to?: string } {
  return { from: dateOf(params.from), to: dateOf(params.to) };
}

/** Query string of a report page / download that keeps the period filter. */
export function reportQuery(report: ReportId, range: { from?: string; to?: string }, withTab: boolean): string {
  const query = new URLSearchParams();
  if (withTab) query.set('tab', report);
  if (PERIOD_REPORTS.includes(report)) {
    if (range.from) query.set('from', range.from);
    if (range.to) query.set('to', range.to);
  }
  const text = query.toString();
  return text ? `?${text}` : '';
}
