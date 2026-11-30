import { getTranslations } from 'next-intl/server';
import { chargesCsv, housingChargesReport } from '@/features/housing/charges';
import { chargesParamsSchema } from '@/features/housing/schema';
import { monthOf, today } from '@/lib/dates';
import { sessionRoom } from '@/lib/room';

/** CSV of "due for housing" for `?month=YYYY-MM`. Not covered by the proxy, so it checks the session itself. */
export async function GET(request: Request) {
  const session = await sessionRoom();
  if (!session) return new Response('Unauthorized', { status: 401 });
  const params = chargesParamsSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  const month = (params.success ? params.data.month : undefined) ?? monthOf(today());
  const t = await getTranslations('housing');
  const body = chargesCsv(await housingChargesReport(session.db, month), (key) => t(key));
  return new Response(body, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="housing-charges-${month}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
