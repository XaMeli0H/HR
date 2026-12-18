export const REPORT_IDS = ['funnel', 'candidates', 'expenses', 'commission', 'payback', 'employers', 'sales', 'recruiting'] as const;
export type ReportId = (typeof REPORT_IDS)[number];

/** Reports that can be narrowed to a period. */
export const PERIOD_REPORTS: readonly ReportId[] = ['candidates', 'expenses', 'commission', 'sales', 'recruiting'];

/** Per-person / per-employer reports with an "include inactive" switch (default off). */
export const ACTIVE_SWITCH_REPORTS: readonly ReportId[] = ['payback', 'employers'];

/** Report options from a query string: the period and the "include inactive" switch. */
export type ReportOptions = { from?: string; to?: string; includeInactive?: boolean };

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

/** The period plus `inactive=1` ("include inactive"); anything else leaves the switch off. */
export function parseReportOptions(params: Record<string, string | string[] | undefined>): ReportOptions {
  const inactive = Array.isArray(params.inactive) ? params.inactive[0] : params.inactive;
  return { ...parseRange(params), includeInactive: inactive === '1' };
}

/** Query string of a report page / download that keeps the period filter and the inactive switch. */
export function reportQuery(report: ReportId, range: ReportOptions, withTab: boolean): string {
  const query = new URLSearchParams();
  if (withTab) query.set('tab', report);
  if (PERIOD_REPORTS.includes(report)) {
    if (range.from) query.set('from', range.from);
    if (range.to) query.set('to', range.to);
  }
  if (ACTIVE_SWITCH_REPORTS.includes(report) && range.includeInactive) query.set('inactive', '1');
  const text = query.toString();
  return text ? `?${text}` : '';
}
