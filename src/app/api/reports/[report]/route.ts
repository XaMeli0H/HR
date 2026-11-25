import { getTranslations } from 'next-intl/server';
import { db } from '@/db';
import { reportCsv } from '@/features/reports/export';
import { isReportId, parseReportOptions } from '@/features/reports/filter';
import { getCurrentUser } from '@/lib/auth';
import { today } from '@/lib/dates';

/** CSV download of one report. Not covered by the proxy, so it checks the session itself. */
export async function GET(request: Request, { params }: RouteContext<'/api/reports/[report]'>) {
  if (!(await getCurrentUser())) return new Response('Unauthorized', { status: 401 });

  const report = (await params).report;
  if (!isReportId(report)) return new Response('Not found', { status: 404 });

  const search = Object.fromEntries(new URL(request.url).searchParams);
  const t = await getTranslations();
  const body = await reportCsv(db, report, parseReportOptions(search), (key) => t(key));
  return new Response(body, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${report}-${today()}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
