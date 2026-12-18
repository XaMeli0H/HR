import { Gauge } from 'lucide-react';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { Badge, buttonClass, Card, EmptyState, PageHeader, Table, Td, Th } from '@/components/ui';
import { db } from '@/db';
import { isReportId } from '@/features/reports/filter';
import { PAGE_NAMES } from '@/features/speed/pages';
import { SLOW_MS, speedByRoute, VERY_SLOW_MS } from '@/features/speed/service';
import { formatDateTime } from '@/lib/dates';
import { requireHost } from '@/lib/room';

export async function generateMetadata() {
  const t = await getTranslations('speed');
  return { title: t('title') };
}

const PERIODS = [
  { days: 1, key: 'day' },
  { days: 7, key: 'week' },
  { days: 30, key: 'month' },
] as const;

/** The host's view of how fast the pages open, slowest first. */
export default async function SpeedPage({ searchParams }: PageProps<'/speed'>) {
  await requireHost();
  const { days: daysParam } = await searchParams;
  const days = PERIODS.find((p) => String(p.days) === daysParam)?.days ?? 7;
  const [t, tReports, locale, rows] = await Promise.all([
    getTranslations('speed'),
    getTranslations('reports.tabs'),
    getLocale(),
    speedByRoute(db, days),
  ]);
  const seconds = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const time = (ms: number) => t('seconds', { value: seconds.format(ms / 1000) });
  const tone = (ms: number) => (ms > VERY_SLOW_MS ? 'danger' : ms > SLOW_MS ? 'warning' : 'neutral');

  const pageName = (route: string) => {
    const [path, query] = route.split('?');
    const key = PAGE_NAMES[path];
    const name = key ? t(`pages.${key}`) : path;
    const tab = query?.startsWith('tab=') ? query.slice(4) : null;
    return tab && path === '/reports' && isReportId(tab) ? `${name}: ${tReports(tab)}` : name;
  };
  const slow = new Set(rows.filter((r) => r.p90 > SLOW_MS).map((r) => r.route)).size;

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <Link href="/rooms" className={buttonClass('secondary', 'sm')}>
            {t('back')}
          </Link>
        }
      />
      <Card
        title={rows.length === 0 ? t('period') : slow > 0 ? t('slowCount', { count: slow }) : t('allFast')}
        actions={
          <div className="flex gap-1" role="group" aria-label={t('period')}>
            {PERIODS.map((p) => (
              <Link
                key={p.days}
                href={`/speed?days=${p.days}`}
                aria-current={p.days === days ? 'page' : undefined}
                className={buttonClass(p.days === days ? 'primary' : 'secondary', 'sm')}
              >
                {t(p.key)}
              </Link>
            ))}
          </div>
        }
      >
        {rows.length === 0 ? (
          <EmptyState icon={<Gauge className="size-8" aria-hidden />} title={t('empty')} description={t('emptyHint')} />
        ) : (
          <>
            <p className="text-muted mb-3 text-sm">{t('hint')}</p>
            <Table>
              <thead>
                <tr>
                  <Th>{t('page')}</Th>
                  <Th>{t('kind')}</Th>
                  <Th className="text-right">{t('count')}</Th>
                  <Th className="text-right">{t('median')}</Th>
                  <Th className="text-right">{t('p90')}</Th>
                  <Th className="text-right">{t('max')}</Th>
                  <Th>{t('lastAt')}</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.kind} ${r.route}`}>
                    <Td>
                      <span className="font-medium">{pageName(r.route)}</span>
                    </Td>
                    <Td label={t('kind')}>{r.kind === 'load' ? t('kindLoad') : t('kindNav')}</Td>
                    <Td label={t('count')} className="text-right">
                      {r.count}
                    </Td>
                    <Td label={t('median')} className="text-right">
                      <Badge tone={tone(r.median)}>{time(r.median)}</Badge>
                    </Td>
                    <Td label={t('p90')} className="text-right">
                      <Badge tone={tone(r.p90)}>{time(r.p90)}</Badge>
                    </Td>
                    <Td label={t('max')} className="text-right">
                      {time(r.max)}
                    </Td>
                    <Td label={t('lastAt')}>{formatDateTime(r.lastAt)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </>
        )}
      </Card>
    </>
  );
}
