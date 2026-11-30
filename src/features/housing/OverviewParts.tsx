import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { Badge, Card, Table, Td, Th } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatDate, formatPeriod } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { BED_BG } from './bedStyle';
import type { HousingEconomics } from './economics';
import type { BedView, LocationSummary } from './queries';
import { BED_STATUSES, type StatusCounts } from './status';

/*
 * Pieces shared by the dashboard and a location page (server components). Both are the same
 * overview, the location page just narrowed to one location.
 */

const BAR: Record<(typeof BED_STATUSES)[number], string> = {
  occupied: BED_BG.occupied,
  soon_free: cn(BED_BG.soon_free, 'stripes'),
  reserved: cn(BED_BG.reserved, 'stripes'),
  free: BED_BG.free,
  unavailable: cn(BED_BG.unavailable, 'stripes'),
};

/** One bar split by status, as wide as the beds it counts. */
export async function StatusBar({ counts, thick = false }: { counts: StatusCounts; thick?: boolean }) {
  const t = await getTranslations('housing');
  if (counts.total === 0) return null;
  return (
    <div
      className={cn('flex w-full min-w-24 gap-px overflow-hidden rounded-full', thick ? 'h-3' : 'h-2')}
      role="img"
      aria-label={BED_STATUSES.map((s) => `${t(`status.${s}`)}: ${counts[s]}`).join(', ')}
    >
      {BED_STATUSES.map((s) =>
        counts[s] > 0 ? (
          <div key={s} className={BAR[s]} style={{ width: `${(counts[s] / counts.total) * 100}%` }} title={`${t(`status.${s}`)}: ${counts[s]}`} />
        ) : null,
      )}
    </div>
  );
}

export async function BarLegend() {
  const t = await getTranslations('housing');
  return (
    <div className="text-muted flex flex-wrap gap-3 text-xs">
      {BED_STATUSES.map((s) => (
        <span key={s} className="flex items-center gap-1">
          <span className={cn('inline-block size-2.5 rounded-full', BAR[s])} aria-hidden />
          {t(`status.${s}`)}
        </span>
      ))}
    </div>
  );
}

/**
 * Five numbers in a row, each with a line in its status colour: all beds, occupied (with the
 * share), free (closed beds noted under it), leaving soon, booked. An overdue checkout shows
 * as a red note under "occupied" only when there is one.
 */
export async function StatSummary({ counts, overdue, days }: { counts: StatusCounts; overdue: number; days: number }) {
  const t = await getTranslations('housing');
  const busy = counts.occupied + counts.soon_free;
  const share = counts.total > 0 ? Math.round((busy / counts.total) * 100) : 0;
  const tiles = [
    { key: 'total', label: t('kpi.allBeds'), value: counts.total, note: null, line: 'bg-fg/80' },
    {
      key: 'occupied',
      label: t('status.occupied'),
      value: busy,
      note: overdue > 0 ? <span className="text-danger">{t('kpi.overdueN', { count: overdue })}</span> : `${share}%`,
      line: BAR.occupied,
    },
    {
      key: 'free',
      label: t('status.free'),
      value: counts.free,
      note: counts.unavailable > 0 ? t('kpi.plusClosed', { count: counts.unavailable }) : null,
      line: BAR.free,
    },
    { key: 'soon_free', label: t('status.soon_free'), value: counts.soon_free, note: t('kpi.withinDays', { count: days }), line: BAR.soon_free },
    { key: 'reserved', label: t('status.reserved'), value: counts.reserved, note: null, line: BAR.reserved },
  ];
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {tiles.map((x) => (
        <div key={x.key} className="bg-surface flex flex-col rounded-xl border p-4">
          <span className="text-muted text-sm">{x.label}</span>
          <span className="text-3xl font-bold tabular-nums">{x.value}</span>
          <span className="text-muted min-h-5 text-sm">{x.note}</span>
          <span className={cn('mt-3 h-1.5 rounded-full', x.line)} aria-hidden />
        </div>
      ))}
    </div>
  );
}

/** The overview: one small card per location with its bar and numbers; a card opens the location. */
export async function LocationTiles({ locations, dateQuery }: { locations: LocationSummary[]; dateQuery: string }) {
  const t = await getTranslations('housing');
  return (
    <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {locations.map((l) => (
        <Link
          key={l.id}
          href={`/housing/locations/${l.id}${dateQuery}`}
          className="bg-surface hover:border-accent flex flex-col gap-3 rounded-xl border p-4 transition-colors"
        >
          <div>
            <div className="text-lg font-semibold">{l.name}</div>
            <div className="text-muted text-sm">
              {t('location.propertiesN', { count: l.properties.length })}
              {l.managerName && ` · ${t('location.managerShort', { name: l.managerName })}`}
            </div>
          </div>
          <StatusBar counts={l.counts} thick />
          <p className="text-sm">
            <span className="font-semibold">{t('location.occupiedOf', { busy: l.counts.occupied + l.counts.soon_free, total: l.counts.total })}</span>
            <span className="text-muted">
              {' · '}
              {t('location.freeN', { count: l.counts.free })} · {t('location.soonN', { count: l.counts.soon_free })} · {t('location.bookedN', { count: l.counts.reserved })}
            </span>
          </p>
        </Link>
      ))}
    </div>
  );
}

/** Locations with their properties; `dateQuery` keeps the chosen date on the links. */
export async function LocationCards({ locations, dateQuery, linkTitle = true }: { locations: LocationSummary[]; dateQuery: string; linkTitle?: boolean }) {
  const t = await getTranslations('housing');
  return (
    <div className="mb-4 flex flex-col gap-4">
      {locations.map((l) => (
        <Card
          key={l.id}
          title={
            linkTitle ? (
              <Link href={`/housing/locations/${l.id}${dateQuery}`} className="hover:text-accent">
                {l.name}
              </Link>
            ) : (
              l.name
            )
          }
          actions={
            <span className="text-muted text-sm">
              {l.managerName ? t('location.managerIs', { name: l.managerName }) : t('location.noManager')}
            </span>
          }
        >
          <div className="mb-3">
            <StatusBar counts={l.counts} />
          </div>
          {l.properties.length === 0 ? (
            <p className="text-muted text-sm">{t('property.none')}</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>{t('fields.property')}</Th>
                  <Th className="w-40">{t('location.beds')}</Th>
                  <Th>{t('status.occupied')}</Th>
                  <Th>{t('status.soon_free')}</Th>
                  <Th>{t('status.free')}</Th>
                  <Th>{t('kpi.total')}</Th>
                </tr>
              </thead>
              <tbody>
                {l.properties.map((p) => (
                  <tr key={p.id} className="hover:bg-surface-hover">
                    <Td className="font-medium">
                      <Link href={`/housing/properties/${p.id}${dateQuery}`} className="hover:text-accent">
                        {p.name}
                      </Link>
                      <span className="text-muted ml-2 text-xs">{t(`ownership.${p.ownership}`)}</span>
                    </Td>
                    <Td label={t('location.beds')}>
                      <StatusBar counts={p.counts} />
                    </Td>
                    <Td label={t('status.occupied')}>{p.counts.occupied}</Td>
                    <Td label={t('status.soon_free')} className="text-warning">
                      {p.counts.soon_free}
                    </Td>
                    <Td label={t('status.free')} className="text-success">
                      {p.counts.free}
                    </Td>
                    <Td label={t('kpi.total')}>{p.counts.total}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      ))}
    </div>
  );
}

/** Past the planned check-out, leaving soon, arriving soon. */
/** How many people each list shows before "N more". */
const SHOWN = 6;

export async function StayLists({
  overdue,
  leaving,
  arriving,
  days,
}: {
  overdue: BedView[];
  leaving: BedView[];
  arriving: BedView[];
  days: number;
}) {
  const t = await getTranslations('housing');
  // Long lists end with a link to the timeline, where every bed is on its row.
  const more = (n: number) =>
    n > SHOWN ? (
      <li>
        <Link href="/housing/timeline" className="text-accent hover:underline">
          {t('lists.more', { count: n - SHOWN })}
        </Link>
      </li>
    ) : null;
  const place = (v: BedView) => (
    <Link href={`/housing/properties/${v.propertyId}`} className="hover:text-accent">
      {v.propertyName} · {t('unit.title', { number: v.unitNumber })} · {t('bed.short', { number: v.bedNumber })}
    </Link>
  );
  return (
    <div className={cn('grid gap-4', overdue.length > 0 ? 'lg:grid-cols-3' : 'lg:grid-cols-2')}>
      {overdue.length > 0 && (
        <Card title={t('lists.overdue', { count: overdue.length })}>
          <ul className="flex flex-col gap-2 text-sm">
            {overdue.slice(0, SHOWN).map((v) => (
              <li key={v.bedId}>
                <Link href={`/candidates/${v.stay!.candidateId}/work`} className="font-medium hover:text-accent">
                  {v.stay!.candidateName}
                </Link>{' '}
                <span className="text-danger">{t('lists.plannedWas', { date: formatDate(v.stay!.plannedCheckOutDate!) })}</span>
                <div className="text-muted">{place(v)}</div>
              </li>
            ))}
            {more(overdue.length)}
          </ul>
        </Card>
      )}
      <Card title={t('lists.leaving', { days })}>
        {leaving.length === 0 ? (
          <p className="text-muted text-sm">{t('lists.none')}</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {leaving.slice(0, SHOWN).map((v) => (
              <li key={v.bedId}>
                <span className="font-medium">{formatDate(v.stay!.plannedCheckOutDate!)}</span> ·{' '}
                <Link href={`/candidates/${v.stay!.candidateId}/work`} className="hover:text-accent">
                  {v.stay!.candidateName}
                </Link>
                {v.nextBooking && <Badge tone="accent">{t('lists.nextBooked', { name: v.nextBooking.name })}</Badge>}
                <div className="text-muted">{place(v)}</div>
              </li>
            ))}
            {more(leaving.length)}
          </ul>
        )}
      </Card>
      <Card title={t('lists.arriving', { days })}>
        {arriving.length === 0 ? (
          <p className="text-muted text-sm">{t('lists.none')}</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {arriving.slice(0, SHOWN).map((v) => (
              <li key={v.bedId}>
                <span className="font-medium">{formatDate(v.nextBooking!.fromDate)}</span> · {v.nextBooking!.name}
                <div className="text-muted">{place(v)}</div>
              </li>
            ))}
            {more(arriving.length)}
          </ul>
        )}
      </Card>
    </div>
  );
}

/** Place cost, losses of the month and leases ending soon. */
export async function MoneyRow({ economics, propertyNames }: { economics: HousingEconomics; propertyNames: Map<number, string> }) {
  const [t, locale] = await Promise.all([getTranslations('housing'), getLocale()]);
  const e = economics;
  const bedDays = e.freeDays + e.occupiedDays + e.unavailableDays;
  const usable = bedDays - e.unavailableDays;
  const occupancy = usable > 0 ? Math.round((e.occupiedDays / usable) * 100) : null;
  return (
    <Card title={t('money.title', { month: formatPeriod(e.period) })} className="mb-4">
      <div className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <div className="text-muted text-xs">{t('money.occupancy')}</div>
          <div className="text-xl font-semibold tabular-nums">{occupancy === null ? '—' : `${occupancy}%`}</div>
          <div className="text-muted text-xs">{t('money.bedDays', { free: e.freeDays, closed: e.unavailableDays })}</div>
        </div>
        <div>
          <div className="text-muted text-xs">{t('money.place')}</div>
          {e.money.length === 0 ? (
            <div className="text-muted">{t('money.noCosts')}</div>
          ) : (
            e.money.map((m) => (
              <div key={m.currency} className="text-xl font-semibold tabular-nums">
                {formatMoney(m.placeMinor, m.currency, locale)}
              </div>
            ))
          )}
        </div>
        <div>
          <div className="text-muted text-xs">{t('money.losses')}</div>
          {e.money.length === 0 ? (
            <div className="text-muted">—</div>
          ) : (
            e.money.map((m) => (
              <div key={m.currency} className={cn('text-xl font-semibold tabular-nums', m.lossMinor > 0 && 'text-danger')}>
                {formatMoney(m.lossMinor, m.currency, locale)}
              </div>
            ))
          )}
        </div>
        <div>
          <div className="text-muted text-xs">{t('money.leases')}</div>
          {e.leasesEnding.length === 0 ? (
            <div className="text-muted">{t('lists.none')}</div>
          ) : (
            <ul className="flex flex-col gap-1">
              {e.leasesEnding.slice(0, 3).map((l) => (
                <li key={l.leaseId}>
                  <Link href={`/housing/properties/${l.propertyId}`} className="hover:text-accent font-medium">
                    {propertyNames.get(l.propertyId)}
                  </Link>{' '}
                  · {formatDate(l.endDate)}
                  {l.noticeDate && <div className="text-muted text-xs">{t('money.notice', { date: formatDate(l.noticeDate) })}</div>}
                </li>
              ))}
              {e.leasesEnding.length > 3 && <li className="text-muted text-xs">{t('money.more', { count: e.leasesEnding.length - 3 })}</li>}
            </ul>
          )}
        </div>
      </div>
    </Card>
  );
}
