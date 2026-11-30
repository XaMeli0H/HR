import { BedDouble, CalendarRange, History, Search, Upload, Wallet } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Badge, Button, buttonClass, Card, EmptyState, Field, Input, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { HOUSING_UNIT_KINDS } from '@/db/enums';
import { countUnreadHousingEvents, listHousingEvents } from '@/features/housing/events';
import { LocationFormButton, PropertyFormButton } from '@/features/housing/HousingForms';
import { MarkEventsRead } from '@/features/housing/MarkEventsRead';
import { findPlaces, getSoonDays, housingOverview, listLocations, type BedView } from '@/features/housing/queries';
import { overviewParamsSchema } from '@/features/housing/schema';
import { BED_STATUSES, SOON_DAYS_CHOICES, type StatusCounts } from '@/features/housing/status';
import { listUsers } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { formatDate, formatDateTime, today } from '@/lib/dates';
import { roomDb } from '@/lib/room';

export async function generateMetadata() {
  const t = await getTranslations('housing');
  return { title: t('title') };
}

const TILE: Record<string, string> = {
  total: '',
  occupied: '',
  soon_free: 'text-warning',
  reserved: 'text-accent',
  free: 'text-success',
  unavailable: 'text-muted',
  overdue: 'text-danger',
};

export default async function HousingPage({ searchParams }: PageProps<'/housing'>) {
  const db = await roomDb();
  const user = await requireUser();
  const params = overviewParamsSchema.parse(await searchParams);
  const todayDate = today();
  const date = params.date ?? todayDate;
  const days = params.days ?? (await getSoonDays(db));
  const searching = params.count !== undefined;
  const [t, overview, locations, users, places, events, unread] = await Promise.all([
    getTranslations('housing'),
    housingOverview(db, date, days),
    listLocations(db),
    listUsers(db),
    searching
      ? findPlaces(db, {
          count: params.count!,
          fromDate: params.from ?? todayDate,
          toDate: params.to ?? null,
          locationId: params.location,
          kind: params.kind,
        })
      : Promise.resolve(null),
    listHousingEvents(db, user.id),
    countUnreadHousingEvents(db, user.id),
  ]);
  const href = (next: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ date: params.date, days: params.days, ...next })) {
      if (v !== undefined) q.set(k, String(v));
    }
    const s = q.toString();
    return s ? `/housing?${s}` : '/housing';
  };
  const counts: StatusCounts & { overdue: number } = { ...overview.total, overdue: overview.overdue.length };
  const place = (v: BedView) => (
    <Link href={`/housing/properties/${v.propertyId}`} className="hover:text-accent">
      {v.propertyName} · {t('unit.title', { number: v.unitNumber })} · {t('bed.short', { number: v.bedNumber })}
    </Link>
  );

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('summary', { total: overview.total.total, free: overview.total.free })}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/housing/timeline" className={buttonClass('secondary')}>
              <CalendarRange className="size-4" aria-hidden />
              {t('timeline.open')}
            </Link>
            <Link href="/housing/charges" className={buttonClass('secondary')}>
              <Wallet className="size-4" aria-hidden />
              {t('charges.open')}
            </Link>
            <Link href="/housing/import" className={buttonClass('secondary')}>
              <Upload className="size-4" aria-hidden />
              {t('import.open')}
            </Link>
            <Link href="/housing/audit" className={buttonClass('secondary')}>
              <History className="size-4" aria-hidden />
              {t('audit.open')}
            </Link>
            <LocationFormButton users={users.filter((u) => u.disabledAt === null).map((u) => ({ id: u.id, name: u.name }))} />
            {locations.length > 0 && <PropertyFormButton locations={locations} />}
          </div>
        }
      />

      <form className="mb-4 flex flex-wrap items-end gap-3" action="/housing">
        <Field label={t('onDate')} htmlFor="housing-date">
          <Input id="housing-date" name="date" type="date" defaultValue={date} />
        </Field>
        <Field label={t('soonDays')} htmlFor="housing-days">
          <Select id="housing-days" name="days" defaultValue={String(days)}>
            {SOON_DAYS_CHOICES.map((d) => (
              <option key={d} value={d}>
                {t('daysN', { count: d })}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" variant="secondary">
          {t('actions.show')}
        </Button>
      </form>

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
        {(['total', ...BED_STATUSES, 'overdue'] as const).map((k) => (
          <div key={k} className="bg-surface rounded-lg border p-3">
            <div className="text-muted text-xs">{k === 'total' ? t('kpi.total') : k === 'overdue' ? t('kpi.overdue') : t(`status.${k}`)}</div>
            <div className={cn('text-2xl font-semibold tabular-nums', TILE[k])}>{counts[k]}</div>
          </div>
        ))}
      </div>

      <Card title={t('search.title')} className="mb-4">
        <form action="/housing" className="flex flex-wrap items-end gap-3">
          {params.date && <input type="hidden" name="date" value={params.date} />}
          {params.days && <input type="hidden" name="days" value={params.days} />}
          <Field label={t('search.count')} htmlFor="search-count">
            <Input id="search-count" name="count" type="number" min={1} max={100} required defaultValue={params.count ?? 1} className="w-24" />
          </Field>
          <Field label={t('fields.location')} htmlFor="search-location">
            <Select id="search-location" name="location" defaultValue={params.location ?? ''}>
              <option value="">{t('search.anyLocation')}</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('fields.from')} htmlFor="search-from">
            <Input id="search-from" name="from" type="date" required defaultValue={params.from ?? todayDate} />
          </Field>
          <Field label={t('fields.to')} htmlFor="search-to">
            <Input id="search-to" name="to" type="date" defaultValue={params.to ?? ''} />
          </Field>
          <Field label={t('unit.kind')} htmlFor="search-kind">
            <Select id="search-kind" name="kind" defaultValue={params.kind ?? ''}>
              <option value="">{t('search.anyKind')}</option>
              {HOUSING_UNIT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`kind.${k}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Button type="submit">
            <Search className="size-4" aria-hidden />
            {t('search.find')}
          </Button>
        </form>
        {places && (
          <div className="mt-4">
            {places.length === 0 ? (
              <p className="text-muted text-sm">{t('search.nothing')}</p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>{t('fields.property')}</Th>
                    <Th>{t('search.freeBeds')}</Th>
                    <Th>{t('search.units')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {places.map((p) => (
                    <tr key={p.propertyId}>
                      <Td className="font-medium">
                        <Link href={`/housing/properties/${p.propertyId}`} className="hover:text-accent">
                          {p.propertyName}
                        </Link>
                        <span className="text-muted ml-2 text-xs">{p.locationName}</span>
                      </Td>
                      <Td label={t('search.freeBeds')}>
                        <span className="flex items-center gap-2">
                          {p.free}
                          {p.oneUnit ? (
                            <Badge tone="success">{t('search.oneUnit')}</Badge>
                          ) : p.free >= params.count! ? (
                            <Badge tone="accent">{t('search.fits')}</Badge>
                          ) : (
                            <Badge tone="warning">{t('search.partly')}</Badge>
                          )}
                        </span>
                      </Td>
                      <Td label={t('search.units')} className="text-muted text-sm">
                        {p.units
                          .map((u) => `${t('unit.title', { number: u.unitNumber })}: ${u.bedNumbers.join(', ')}`)
                          .join(' · ')}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </div>
        )}
      </Card>

      {overview.locations.length === 0 ? (
        <Card>
          <EmptyState icon={<BedDouble className="size-8" aria-hidden />} title={t('empty')} />
        </Card>
      ) : (
        <div className="mb-4 flex flex-col gap-4">
          {overview.locations.map((l) => (
            <Card
              key={l.id}
              title={l.name}
              actions={
                <span className="text-muted text-sm">
                  {l.managerName ? t('location.managerIs', { name: l.managerName }) : t('location.noManager')}
                </span>
              }
            >
              {l.properties.length === 0 ? (
                <p className="text-muted text-sm">{t('property.none')}</p>
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>{t('fields.property')}</Th>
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
                          <Link href={`/housing/properties/${p.id}${params.date ? `?date=${params.date}` : ''}`} className="hover:text-accent">
                            {p.name}
                          </Link>
                          <span className="text-muted ml-2 text-xs">{t(`ownership.${p.ownership}`)}</span>
                        </Td>
                        <Td label={t('status.occupied')}>{p.counts.occupied}</Td>
                        <Td label={t('status.soon_free')} className="text-warning">{p.counts.soon_free}</Td>
                        <Td label={t('status.free')} className="text-success">{p.counts.free}</Td>
                        <Td label={t('kpi.total')}>{p.counts.total}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>
          ))}
        </div>
      )}

      <Card
        title={unread > 0 ? `${t('events.title')} · ${t('events.unread', { count: unread })}` : t('events.title')}
        actions={unread > 0 ? <MarkEventsRead /> : undefined}
        className="mb-4"
      >
        {events.length === 0 ? (
          <p className="text-muted text-sm">{t('events.none')}</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {events.map((e) => (
              <li key={e.id} className={cn(!e.read && 'font-medium')}>
                <span className="text-muted mr-2 text-xs tabular-nums">{formatDateTime(e.at)}</span>
                {e.candidateId !== null && (
                  <Link href={`/candidates/${e.candidateId}/work`} className="hover:text-accent">
                    {e.candidateName}
                  </Link>
                )}
                {' — '}
                <span className={cn(e.type === 'checkout_conflict' && 'text-danger')}>
                  {t(`events.type.${e.type}`, { date: e.date ? formatDate(e.date) : '' })}
                </span>
                {e.propertyId !== null && (
                  <div className="text-muted text-xs font-normal">
                    <Link href={`/housing/properties/${e.propertyId}`} className="hover:text-accent">
                      {e.propertyName} · {t('unit.title', { number: e.unitNumber ?? '' })} · {t('bed.short', { number: e.bedNumber ?? '' })}
                    </Link>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title={t('lists.overdue', { count: overview.overdue.length })}>
          {overview.overdue.length === 0 ? (
            <p className="text-muted text-sm">{t('lists.none')}</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {overview.overdue.map((v) => (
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
          {overview.leaving.length === 0 ? (
            <p className="text-muted text-sm">{t('lists.none')}</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {overview.leaving.map((v) => (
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
          {overview.arriving.length === 0 ? (
            <p className="text-muted text-sm">{t('lists.none')}</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {overview.arriving.map((v) => (
                <li key={v.bedId}>
                  <span className="font-medium">{formatDate(v.nextBooking!.fromDate)}</span> · {v.nextBooking!.name}
                  <div className="text-muted">{place(v)}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {params.date && (
        <p className="text-muted mt-4 text-sm">
          <Link href={href({ date: undefined })} className="hover:text-accent">
            {t('backToToday')}
          </Link>
        </p>
      )}
    </>
  );
}
