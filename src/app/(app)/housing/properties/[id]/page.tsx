import { CalendarRange, ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { Button, buttonClass, Card, Field, Input, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { listCandidateOptions } from '@/features/candidates/service';
import { BedPlan } from '@/features/housing/BedPlan';
import { CostFormButton, LeaseFileButton, LeaseFormButton, PropertyFormButton, UnitFormButton } from '@/features/housing/HousingForms';
import { listCosts } from '@/features/housing/leases';
import { getSoonDays, propertyPlan } from '@/features/housing/queries';
import { planParamsSchema } from '@/features/housing/schema';
import { SOON_DAYS_CHOICES } from '@/features/housing/status';
import { getBaseCurrency } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';
import { formatDate, formatPeriod, monthOf, today } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { roomDb } from '@/lib/room';

export default async function PropertyPage({ params, searchParams }: PageProps<'/housing/properties/[id]'>) {
  const db = await roomDb();
  await requireUser();
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const query = planParamsSchema.parse(await searchParams);
  const todayDate = today();
  const date = query.date ?? todayDate;
  const days = query.days ?? (await getSoonDays(db));
  const [t, locale, plan, candidates, currency, costs] = await Promise.all([
    getTranslations('housing'),
    getLocale(),
    propertyPlan(db, id, date, days),
    listCandidateOptions(db),
    getBaseCurrency(db),
    listCosts(db, id),
  ]);
  if (!plan) notFound();
  const { property, units, counts, leases } = plan;
  const beds = units.flatMap((u) =>
    u.beds.map((b) => ({
      id: b.bedId,
      name: `${t('unit.title', { number: u.number })} · ${t('bed.short', { number: b.bedNumber })} — ${t(`status.${b.status}`)}`,
    })),
  );

  return (
    <>
      <Link href="/housing" className="text-muted hover:text-fg mb-2 inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden />
        {t('title')}
      </Link>
      <PageHeader
        title={property.name}
        description={[property.locationName, property.address, t(`ownership.${property.ownership}`)].filter(Boolean).join(' · ')}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              href={`/housing/timeline?property=${property.id}`}
              className={buttonClass('secondary')}
            >
              <CalendarRange className="size-4" aria-hidden />
              {t('timeline.open')}
            </Link>
            <UnitFormButton propertyId={property.id} />
            <PropertyFormButton property={property} />
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <form className="flex flex-wrap items-end gap-3">
          <Field label={t('onDate')} htmlFor="plan-date">
            <Input id="plan-date" name="date" type="date" defaultValue={date} />
          </Field>
          <Field label={t('soonDays')} htmlFor="plan-days">
            <Select id="plan-days" name="days" defaultValue={String(days)}>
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
        <p className="text-muted text-sm">
          {t('planCounts', {
            total: counts.total,
            occupied: counts.occupied + counts.soon_free,
            free: counts.free,
            reserved: counts.reserved,
          })}
        </p>
      </div>

      {(property.siteContactName || property.siteContactPhone || property.rules) && (
        <Card className="mb-4">
          <div className="flex flex-col gap-1 text-sm">
            {(property.siteContactName || property.siteContactPhone) && (
              <p>
                <span className="text-muted">{t('property.contact')}:</span> {property.siteContactName}{' '}
                {property.siteContactPhone && <a href={`tel:${property.siteContactPhone}`}>{property.siteContactPhone}</a>}
              </p>
            )}
            {property.rules && (
              <p className="whitespace-pre-line">
                <span className="text-muted">{t('property.rules')}:</span> {property.rules}
              </p>
            )}
          </div>
        </Card>
      )}

      <Card className="mb-4">
        {units.length === 0 ? (
          <p className="text-muted text-sm">{t('unit.none')}</p>
        ) : (
          <BedPlan units={units} today={todayDate} candidates={candidates} beds={beds} currency={currency} />
        )}
      </Card>

      {property.ownership !== 'own' && (
        <Card title={t('lease.title')} actions={<LeaseFormButton propertyId={property.id} today={todayDate} currency={currency} />} className="mb-4">
          {leases.length === 0 ? (
            <p className="text-muted text-sm">{t('lease.none')}</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>{t('lease.landlord')}</Th>
                  <Th>{t('lease.term')}</Th>
                  <Th>{t('lease.monthly')}</Th>
                  <Th>{t('lease.noticeDays')}</Th>
                  <Th>{t('lease.file')}</Th>
                </tr>
              </thead>
              <tbody>
                {leases.map((l) => (
                  <tr key={l.id}>
                    <Td className="font-medium">
                      {l.landlordName}
                      {l.landlordContact && <span className="text-muted ml-2 text-xs">{l.landlordContact}</span>}
                    </Td>
                    <Td label={t('lease.term')}>
                      {formatDate(l.startDate)} — {l.endDate ? formatDate(l.endDate) : t('stay.openEnded')}
                    </Td>
                    <Td label={t('lease.monthly')}>{formatMoney(l.monthlyMinor, l.currency, locale)}</Td>
                    <Td label={t('lease.noticeDays')}>{l.noticeDays ?? '—'}</Td>
                    <Td label={t('lease.file')}>
                      <span className="flex flex-wrap items-center gap-2">
                        {l.fileName ? (
                          <a href={`/api/housing/leases/${l.id}/file`} target="_blank" rel="noopener" className="text-accent max-w-48 truncate hover:underline">
                            {l.fileName}
                          </a>
                        ) : (
                          <span className="text-muted text-sm">{t('lease.noFile')}</span>
                        )}
                        <LeaseFileButton leaseId={l.id} hasFile={l.fileName !== null} />
                      </span>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}

      <Card title={t('cost.title')} actions={<CostFormButton propertyId={property.id} period={monthOf(todayDate)} currency={currency} />}>
        <p className="text-muted mb-3 text-sm">{t('cost.hint')}</p>
        {costs.length === 0 ? (
          <p className="text-muted text-sm">{t('cost.none')}</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t('cost.period')}</Th>
                <Th>{t('cost.category')}</Th>
                <Th>{t('cost.amount')}</Th>
                <Th>{t('fields.notes')}</Th>
              </tr>
            </thead>
            <tbody>
              {costs.map((c) => (
                <tr key={c.id}>
                  <Td className="tabular-nums">{formatPeriod(c.period)}</Td>
                  <Td label={t('cost.category')}>{t(`costCategory.${c.category}`)}</Td>
                  <Td label={t('cost.amount')} className="tabular-nums">
                    {formatMoney(c.amountMinor, c.currency, locale)}
                  </Td>
                  <Td label={t('fields.notes')} className="text-muted text-sm">
                    {c.notes ?? ''}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
