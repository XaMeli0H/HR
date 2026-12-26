import { BedDouble, CalendarRange, MoreHorizontal, Search } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Button, buttonClass, Card, EmptyState, Field, Input, PageHeader, Select } from '@/components/ui';
import { HOUSING_UNIT_KINDS } from '@/db/enums';
import { listCandidateOptions } from '@/features/candidates/service';
import { listEmployerOptions } from '@/features/employers/service';
import { GroupBooking } from '@/features/housing/GroupBooking';
import { countUnreadHousingEvents, listHousingEvents } from '@/features/housing/events';
import { HousingFilterBar } from '@/features/housing/HousingFilterBar';
import { LocationFormButton, PropertyFormButton } from '@/features/housing/HousingForms';
import { MarkEventsRead } from '@/features/housing/MarkEventsRead';
import { housingEconomics } from '@/features/housing/economics';
import { LocationTiles, MoneyRow, StatSummary, StayLists } from '@/features/housing/OverviewParts';
import {
  findPlaces,
  getSoonDays,
  housingOverview,
  listLocations,
  listPropertyOptions,
  type OverviewFilter,
} from '@/features/housing/queries';
import { HOUSING_TABS, overviewParamsSchema, type HousingTab } from '@/features/housing/schema';
import { listUsers } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { formatDate, formatDateTime, today } from '@/lib/dates';
import { roomDb } from '@/lib/room';

export async function generateMetadata() {
  const t = await getTranslations('housing');
  return { title: t('title') };
}

export default async function HousingPage({ searchParams }: PageProps<'/housing'>) {
  const db = await roomDb();
  const user = await requireUser();
  const params = overviewParamsSchema.parse(await searchParams);
  const tab: HousingTab = params.tab ?? 'overview';
  const todayDate = today();
  const date = params.date ?? todayDate;
  const soonDays = getSoonDays(db);
  const filter: OverviewFilter = {
    locationId: params.inLocation,
    propertyId: params.property,
    ownership: params.ownership,
    kind: params.gender,
    status: params.status,
    employerId: params.employer,
  };
  const [t, defaultDays, locations, properties, unread, users] = await Promise.all([
    getTranslations('housing'),
    soonDays,
    listLocations(db),
    listPropertyOptions(db),
    countUnreadHousingEvents(db, user.id),
    listUsers(db),
  ]);
  const days = params.days ?? defaultDays;
  const activeUsers = users.filter((u) => u.disabledAt === null).map((u) => ({ id: u.id, name: u.name }));

  // The date and filters travel between the overview and the money tab; the search has its own.
  const filterQuery = new URLSearchParams();
  for (const [k, v] of Object.entries({
    date: params.date,
    days: params.days,
    inLocation: params.inLocation,
    property: params.property,
    ownership: params.ownership,
    gender: params.gender,
    status: params.status,
    employer: params.employer,
  })) {
    if (v !== undefined) filterQuery.set(k, String(v));
  }
  const tabHref = (next: HousingTab) => {
    const q = new URLSearchParams(next === 'overview' || next === 'money' ? filterQuery : undefined);
    if (next !== 'overview') q.set('tab', next);
    const s = q.toString();
    return s ? `/housing?${s}` : '/housing';
  };

  return (
    <>
      <PageHeader
        title={t('title')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/housing/timeline" className={buttonClass('secondary')}>
              <CalendarRange className="size-4" aria-hidden />
              {t('timeline.open')}
            </Link>
            {locations.length > 0 ? <PropertyFormButton locations={locations} /> : <LocationFormButton users={activeUsers} />}
            <details className="relative">
              <summary className={cn(buttonClass('secondary'), 'cursor-pointer list-none [&::-webkit-details-marker]:hidden')} aria-label={t('more')}>
                <MoreHorizontal className="size-4" aria-hidden />
              </summary>
              <div className="bg-surface absolute right-0 z-20 mt-1 flex w-56 flex-col gap-1 rounded-lg border p-1 shadow-lg [&>a]:rounded-md [&>a]:px-3 [&>a]:py-2 [&>a]:text-sm [&>a:hover]:bg-surface-hover">
                {locations.length > 0 && <LocationFormButton users={activeUsers} />}
                <Link href="/housing/charges">{t('charges.open')}</Link>
                <Link href="/housing/import">{t('import.open')}</Link>
                <Link href="/housing/audit">{t('audit.open')}</Link>
              </div>
            </details>
          </div>
        }
      />

      <nav className="mb-4 flex gap-1 overflow-x-auto border-b">
        {HOUSING_TABS.map((k) => (
          <Link
            key={k}
            href={tabHref(k)}
            aria-current={tab === k ? 'page' : undefined}
            className={cn(
              '-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm whitespace-nowrap',
              tab === k ? 'border-accent text-fg font-medium' : 'text-muted hover:text-fg border-transparent',
            )}
          >
            {t(`tabs.${k}`)}
            {k === 'events' && unread > 0 && (
              <span className="bg-danger rounded-full px-1.5 text-xs leading-5 font-medium text-white tabular-nums">{unread}</span>
            )}
          </Link>
        ))}
      </nav>

      {(tab === 'overview' || tab === 'money') && (
        <FilteredTab
          tab={tab}
          db={db}
          date={date}
          days={days}
          defaults={{ date: todayDate, days: defaultDays }}
          filter={filter}
          params={params}
          locations={locations}
          properties={properties}
        />
      )}
      {tab === 'search' && <SearchTab db={db} params={params} locations={locations} todayDate={todayDate} />}
      {tab === 'events' && <EventsTab db={db} userId={user.id} unread={unread} />}
    </>
  );
}

type Params = ReturnType<typeof overviewParamsSchema.parse>;
type RoomDb = Awaited<ReturnType<typeof roomDb>>;

async function FilteredTab({
  tab,
  db,
  date,
  days,
  defaults,
  filter,
  params,
  locations,
  properties,
}: {
  tab: 'overview' | 'money';
  db: RoomDb;
  date: string;
  days: number;
  defaults: { date: string; days: number };
  filter: OverviewFilter;
  params: Params;
  locations: { id: number; name: string }[];
  properties: { id: number; name: string; locationId: number }[];
}) {
  const t = await getTranslations('housing');
  const [overview, employers] = await Promise.all([housingOverview(db, date, days, filter), listEmployerOptions(db)]);
  const bar = (
    <HousingFilterBar
      values={{ date, days, ...filter, inLocation: filter.locationId, property: filter.propertyId, gender: filter.kind, employer: filter.employerId }}
      defaults={defaults}
      keep={{ tab: tab === 'overview' ? undefined : tab }}
      locations={locations}
      properties={properties}
      employers={employers}
    />
  );

  if (tab === 'money') {
    const economics = await housingEconomics(db, overview.propertyBeds, date);
    return (
      <>
        {bar}
        <MoneyRow economics={economics} propertyNames={new Map(properties.map((p) => [p.id, p.name]))} />
        <Link href="/housing/charges" className="text-accent text-sm hover:underline">
          {t('charges.open')} →
        </Link>
      </>
    );
  }

  return (
    <>
      {bar}
      {overview.locations.length === 0 ? (
        <Card>
          <EmptyState icon={<BedDouble className="size-8" aria-hidden />} title={t('empty')} />
        </Card>
      ) : (
        <>
          <StatSummary counts={overview.total} overdue={overview.overdue.length} days={days} />
          <LocationTiles locations={overview.locations} dateQuery={params.date ? `?date=${params.date}` : ''} />
        </>
      )}
      <StayLists overdue={overview.overdue} leaving={overview.leaving} arriving={overview.arriving} days={days} />
    </>
  );
}

async function SearchTab({ db, params, locations, todayDate }: { db: RoomDb; params: Params; locations: { id: number; name: string }[]; todayDate: string }) {
  const t = await getTranslations('housing');
  const searching = params.count !== undefined;
  const [places, candidates] = await Promise.all([
    searching
      ? findPlaces(db, {
          count: params.count!,
          fromDate: params.from ?? todayDate,
          toDate: params.to ?? null,
          locationId: params.location,
          kind: params.kind,
        })
      : Promise.resolve(null),
    searching ? listCandidateOptions(db) : Promise.resolve([]),
  ]);
  return (
    <Card>
      <form action="/housing" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="tab" value="search" />
        <Field label={t('search.count')} htmlFor="search-count">
          {/* cn() keeps the Input's own w-full, so the width is set on a wrapper. */}
          <div className="w-24">
            <Input id="search-count" name="count" type="number" min={1} max={100} required defaultValue={params.count ?? 1} />
          </div>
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
            <GroupBooking places={places} candidates={candidates} fromDate={params.from ?? todayDate} toDate={params.to ?? null} count={params.count!} />
          )}
        </div>
      )}
    </Card>
  );
}

async function EventsTab({ db, userId, unread }: { db: RoomDb; userId: number; unread: number }) {
  const t = await getTranslations('housing');
  const events = await listHousingEvents(db, userId);
  return (
    <Card
      title={unread > 0 ? `${t('events.title')} · ${t('events.unread', { count: unread })}` : t('events.title')}
      actions={
        <div className="flex items-center gap-2">
          {unread > 0 && <MarkEventsRead />}
          <Link href="/housing/audit" className={buttonClass('ghost', 'sm')}>
            {t('audit.open')}
          </Link>
        </div>
      }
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
  );
}
