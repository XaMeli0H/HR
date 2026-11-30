import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { Card, Table, Td, Th } from '@/components/ui';
import { listCandidateOptions } from '@/features/candidates/service';
import { BedPlan } from '@/features/housing/BedPlan';
import { DateBar } from '@/features/housing/HousingFilterBar';
import { CostFormButton, LeaseFileButton, LeaseFormButton, PropertyFormButton, UnitFormButton } from '@/features/housing/HousingForms';
import { listCosts } from '@/features/housing/leases';
import { getSoonDays, propertyPlan } from '@/features/housing/queries';
import { planParamsSchema } from '@/features/housing/schema';
import { addDays } from '@/features/housing/status';
import { getBaseCurrency } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { formatDate, formatPeriod, monthOf, today } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { roomDb } from '@/lib/room';

export default async function PropertyPage({ params, searchParams }: PageProps<'/housing/properties/[id]'>) {
  const db = await roomDb();
  await requireUser();
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const query = planParamsSchema.parse(await searchParams);
  const tab = query.tab ?? 'plan';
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
  // The lease in force (or the next one): its end and the last day to give notice matter most.
  const lease =
    leases.find((l) => l.startDate <= todayDate && (l.endDate === null || l.endDate >= todayDate)) ??
    leases.find((l) => l.startDate > todayDate) ??
    null;
  const noticeBy = lease?.endDate && lease.noticeDays ? addDays(lease.endDate, -lease.noticeDays) : null;
  const dateQuery = query.date ? `&date=${query.date}` : '';
  const tabs = [
    { key: 'plan', label: t('propertyTabs.plan'), href: `/housing/properties/${property.id}${query.date ? `?date=${query.date}` : ''}` },
    { key: 'timeline', label: t('propertyTabs.timeline'), href: `/housing/timeline?property=${property.id}` },
    { key: 'lease', label: t('propertyTabs.lease'), href: `/housing/properties/${property.id}?tab=lease${dateQuery}` },
    { key: 'audit', label: t('propertyTabs.audit'), href: '/housing/audit' },
  ];

  return (
    <>
      <Link href={`/housing/locations/${property.locationId}`} className="text-muted hover:text-fg mb-2 inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden />
        {property.locationName}
      </Link>
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">
            {property.name}
            <span className="text-muted ml-2 text-base font-normal">
              {[property.address, property.locationName].filter(Boolean).join(' · ')}
            </span>
          </h1>
          <p className="text-muted mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span className="bg-fg text-bg rounded-full px-2.5 py-0.5 text-xs font-semibold">{t(`ownership.${property.ownership}`)}</span>
            {lease?.endDate && <span>{t('head.leaseUntil', { date: formatDate(lease.endDate) })}</span>}
            {noticeBy && (
              <span className={cn(noticeBy <= addDays(todayDate, 30) && 'text-warning font-medium')}>
                · {t('head.noticeBy', { date: formatDate(noticeBy) })}
              </span>
            )}
            {lease && <span>· {t('head.perMonth', { amount: formatMoney(lease.monthlyMinor, lease.currency, locale) })}</span>}
            {(property.siteContactName || property.siteContactPhone) && (
              <span>
                · {t('property.contact')}: {property.siteContactName}{' '}
                {property.siteContactPhone && <a href={`tel:${property.siteContactPhone}`}>{property.siteContactPhone}</a>}
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <UnitFormButton propertyId={property.id} />
          <PropertyFormButton property={property} />
        </div>
      </header>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <nav className="bg-surface flex rounded-lg border p-0.5 text-sm">
          {tabs.map((x) => (
            <Link
              key={x.key}
              href={x.href}
              aria-current={tab === x.key ? 'page' : undefined}
              className={cn('rounded-md px-3 py-1.5 whitespace-nowrap', tab === x.key ? 'bg-bg font-medium shadow-sm' : 'text-muted hover:text-fg')}
            >
              {x.label}
            </Link>
          ))}
        </nav>
        {tab === 'plan' && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-muted text-sm">
              {t('planCounts', {
                total: counts.total,
                occupied: counts.occupied + counts.soon_free,
                free: counts.free,
                reserved: counts.reserved,
              })}
            </p>
            <DateBar date={date} today={todayDate} />
          </div>
        )}
      </div>

      {tab === 'plan' && (
        <>
          {property.rules && (
            <p className="text-muted mb-4 text-sm whitespace-pre-line">
              <span className="font-medium">{t('property.rules')}:</span> {property.rules}
            </p>
          )}
          <Card>
            {units.length === 0 ? (
              <p className="text-muted text-sm">{t('unit.none')}</p>
            ) : (
              <BedPlan units={units} today={todayDate} candidates={candidates} beds={beds} currency={currency} />
            )}
          </Card>
        </>
      )}

      {tab === 'lease' && (
        <>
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
      )}
    </>
  );
}
