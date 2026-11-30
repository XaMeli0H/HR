import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { Badge, Button, Card, Field, Select, Table, Td, Th } from '@/components/ui';
import { HOUSING_OWNERSHIPS, HOUSING_UNIT_KINDS } from '@/db/enums';
import { cn } from '@/lib/cn';
import { formatDate, formatPeriod } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import type { HousingEconomics } from './economics';
import type { BedView, LocationSummary, OverviewFilter } from './queries';
import { BED_STATUSES, type StatusCounts } from './status';

/*
 * Pieces shared by the dashboard and a location page (server components). Both are the same
 * overview, the location page just narrowed to one location.
 */

const BAR: Record<(typeof BED_STATUSES)[number], string> = {
  occupied: 'bg-fg/70',
  soon_free: 'bg-warning',
  reserved: 'bg-accent',
  free: 'bg-success',
  unavailable: 'bg-muted/40',
};

/** One bar split by status, as wide as the beds it counts. */
export async function StatusBar({ counts }: { counts: StatusCounts }) {
  const t = await getTranslations('housing');
  if (counts.total === 0) return null;
  return (
    <div className="flex h-2 w-full min-w-24 overflow-hidden rounded-full" role="img" aria-label={BED_STATUSES.map((s) => `${t(`status.${s}`)}: ${counts[s]}`).join(', ')}>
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
  const place = (v: BedView) => (
    <Link href={`/housing/properties/${v.propertyId}`} className="hover:text-accent">
      {v.propertyName} · {t('unit.title', { number: v.unitNumber })} · {t('bed.short', { number: v.bedNumber })}
    </Link>
  );
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title={t('lists.overdue', { count: overdue.length })}>
        {overdue.length === 0 ? (
          <p className="text-muted text-sm">{t('lists.none')}</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {overdue.map((v) => (
              <li key={v.bedId}>
                <Link href={`/candidates/${v.stay!.candidateId}/work`} className="font-medium hover:text-accent">
                  {v.stay!.candidateName}
                </Link>{' '}
                <span className="text-danger">{t('lists.plannedWas', { date: formatDate(v.stay!.plannedCheckOutDate!) })}</span>
                <div className="text-muted">{place(v)}</div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title={t('lists.leaving', { days })}>
        {leaving.length === 0 ? (
          <p className="text-muted text-sm">{t('lists.none')}</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {leaving.map((v) => (
              <li key={v.bedId}>
                <span className="font-medium">{formatDate(v.stay!.plannedCheckOutDate!)}</span> ·{' '}
                <Link href={`/candidates/${v.stay!.candidateId}/work`} className="hover:text-accent">
                  {v.stay!.candidateName}
                </Link>
                {v.nextBooking && <Badge tone="accent">{t('lists.nextBooked', { name: v.nextBooking.name })}</Badge>}
                <div className="text-muted">{place(v)}</div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title={t('lists.arriving', { days })}>
        {arriving.length === 0 ? (
          <p className="text-muted text-sm">{t('lists.none')}</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {arriving.map((v) => (
              <li key={v.bedId}>
                <span className="font-medium">{formatDate(v.nextBooking!.fromDate)}</span> · {v.nextBooking!.name}
                <div className="text-muted">{place(v)}</div>
              </li>
            ))}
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

/** Narrowing of the overview. Hidden fields keep the date and horizon. */
export async function OverviewFilters({
  action,
  filter,
  keep,
  locations,
  properties,
  employers,
}: {
  action: string;
  filter: OverviewFilter;
  keep: Record<string, string | number | undefined>;
  locations?: { id: number; name: string }[];
  properties: { id: number; name: string }[];
  employers: { id: number; name: string }[];
}) {
  const t = await getTranslations('housing');
  return (
    <form action={action} className="mb-4 flex flex-wrap items-end gap-3">
      {Object.entries(keep).map(([k, v]) => (v === undefined ? null : <input key={k} type="hidden" name={k} value={v} />))}
      {locations && (
        <Field label={t('fields.location')} htmlFor="f-location">
          <Select id="f-location" name="inLocation" defaultValue={filter.locationId ?? ''}>
            <option value="">{t('filter.all')}</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label={t('fields.property')} htmlFor="f-property">
        <Select id="f-property" name="property" defaultValue={filter.propertyId ?? ''}>
          <option value="">{t('filter.all')}</option>
          {properties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('property.ownership')} htmlFor="f-ownership">
        <Select id="f-ownership" name="ownership" defaultValue={filter.ownership ?? ''}>
          <option value="">{t('filter.all')}</option>
          {HOUSING_OWNERSHIPS.map((o) => (
            <option key={o} value={o}>
              {t(`ownership.${o}`)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('unit.kind')} htmlFor="f-kind">
        <Select id="f-kind" name="gender" defaultValue={filter.kind ?? ''}>
          <option value="">{t('filter.all')}</option>
          {HOUSING_UNIT_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`kind.${k}`)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('filter.status')} htmlFor="f-status">
        <Select id="f-status" name="status" defaultValue={filter.status ?? ''}>
          <option value="">{t('filter.all')}</option>
          {BED_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('filter.employer')} htmlFor="f-employer">
        <Select id="f-employer" name="employer" defaultValue={filter.employerId ?? ''}>
          <option value="">{t('filter.all')}</option>
          {employers.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </Select>
      </Field>
      <Button type="submit" variant="secondary">
        {t('actions.show')}
      </Button>
    </form>
  );
}
