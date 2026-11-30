import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Button, Field, Input, PageHeader, Select } from '@/components/ui';
import { listEmployerOptions } from '@/features/employers/service';
import { housingEconomics } from '@/features/housing/economics';
import { PropertyFormButton } from '@/features/housing/HousingForms';
import { BarLegend, LocationCards, MoneyRow, OverviewFilters, StayLists } from '@/features/housing/OverviewParts';
import { getSoonDays, housingOverview, listLocations, listPropertyOptions, type OverviewFilter } from '@/features/housing/queries';
import { overviewParamsSchema } from '@/features/housing/schema';
import { SOON_DAYS_CHOICES } from '@/features/housing/status';
import { requireUser } from '@/lib/auth';
import { today } from '@/lib/dates';
import { roomDb } from '@/lib/room';

/** One location: its properties with occupancy bars, money of the month, who leaves and arrives. */
export default async function LocationPage({ params, searchParams }: PageProps<'/housing/locations/[id]'>) {
  const db = await roomDb();
  await requireUser();
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const query = overviewParamsSchema.parse(await searchParams);
  const date = query.date ?? today();
  const days = query.days ?? (await getSoonDays(db));
  const filter: OverviewFilter = {
    locationId: id,
    propertyId: query.property,
    ownership: query.ownership,
    kind: query.gender,
    status: query.status,
    employerId: query.employer,
  };
  const [t, overview, properties, employers, locations] = await Promise.all([
    getTranslations('housing'),
    housingOverview(db, date, days, filter),
    listPropertyOptions(db, id),
    listEmployerOptions(db),
    listLocations(db),
  ]);
  const location = overview.locations.find((l) => l.id === id);
  if (!location) notFound();
  const economics = await housingEconomics(db, overview.propertyBeds, date);
  const self = `/housing/locations/${id}`;

  return (
    <>
      <Link href={`/housing${query.date ? `?date=${query.date}` : ''}`} className="text-muted hover:text-fg mb-2 inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden />
        {t('title')}
      </Link>
      <PageHeader
        title={location.name}
        description={[
          location.managerName ? t('location.managerIs', { name: location.managerName }) : t('location.noManager'),
          t('summary', { total: location.counts.total, free: location.counts.free }),
        ].join(' · ')}
        actions={<PropertyFormButton locations={locations} />}
      />

      <form className="mb-4 flex flex-wrap items-end gap-3" action={self}>
        <Field label={t('onDate')} htmlFor="location-date">
          <Input id="location-date" name="date" type="date" defaultValue={date} />
        </Field>
        <Field label={t('soonDays')} htmlFor="location-days">
          <Select id="location-days" name="days" defaultValue={String(days)}>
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

      <OverviewFilters action={self} filter={filter} keep={{ date: query.date, days: query.days }} properties={properties} employers={employers} />
      <MoneyRow economics={economics} propertyNames={new Map(properties.map((p) => [p.id, p.name]))} />
      <div className="mb-2">
        <BarLegend />
      </div>
      <LocationCards locations={[location]} dateQuery={query.date ? `?date=${query.date}` : ''} linkTitle={false} />
      <StayLists overdue={overview.overdue} leaving={overview.leaving} arriving={overview.arriving} days={days} />
    </>
  );
}
