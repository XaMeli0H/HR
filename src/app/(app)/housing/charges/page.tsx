import { ChevronLeft, Download } from 'lucide-react';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { Button, buttonClass, Card, Input, PageHeader, Table, Td, Th } from '@/components/ui';
import { housingChargesReport } from '@/features/housing/charges';
import { chargesParamsSchema } from '@/features/housing/schema';
import { requireUser } from '@/lib/auth';
import { formatDate, formatPeriod, monthOf, today } from '@/lib/dates';
import { formatMoney, type Currency } from '@/lib/money';
import { roomDb } from '@/lib/room';

export async function generateMetadata() {
  const t = await getTranslations('housing');
  return { title: t('charges.title') };
}

export default async function HousingChargesPage({ searchParams }: PageProps<'/housing/charges'>) {
  const db = await roomDb();
  await requireUser();
  const month = chargesParamsSchema.parse(await searchParams).month ?? monthOf(today());
  const [t, locale, report] = await Promise.all([getTranslations('housing'), getLocale(), housingChargesReport(db, month)]);
  const money = (minor: number, currency: Currency) => formatMoney(minor, currency, locale);

  return (
    <>
      <Link href="/housing" className="text-muted hover:text-fg mb-2 inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden />
        {t('title')}
      </Link>
      <PageHeader
        title={t('charges.title')}
        description={t('charges.hint')}
        actions={
          <a href={`/api/housing/charges?month=${month}`} className={buttonClass('secondary')}>
            <Download className="size-4" aria-hidden />
            {t('charges.download')}
          </a>
        }
      />
      <form className="mb-4 flex flex-wrap items-end gap-3" action="/housing/charges">
        <Input name="month" type="month" defaultValue={month} aria-label={t('charges.month')} className="sm:w-auto" />
        <Button type="submit" variant="secondary">
          {t('actions.show')}
        </Button>
      </form>

      <div className="mb-4 grid gap-4 md:grid-cols-2">
        <Card title={t('charges.totals', { month: formatPeriod(month) })}>
          {report.totals.length === 0 ? (
            <p className="text-muted text-sm">{t('charges.none')}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {report.totals.map((x) => (
                <li key={`${x.payer}-${x.currency}`} className="flex justify-between gap-4">
                  <span>{t(`payer.${x.payer}`)}</span>
                  <span className="font-medium tabular-nums">{money(x.amountMinor, x.currency)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t('charges.net')}>
          {report.properties.length === 0 ? (
            <p className="text-muted text-sm">{t('charges.none')}</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>{t('charges.property')}</Th>
                  <Th>{t('charges.costs')}</Th>
                  <Th>{t('charges.charged')}</Th>
                  <Th>{t('charges.netCost')}</Th>
                </tr>
              </thead>
              <tbody>
                {report.properties.map((p) => (
                  <tr key={`${p.propertyId}-${p.currency}`}>
                    <Td className="font-medium">
                      <Link href={`/housing/properties/${p.propertyId}`} className="hover:text-accent">
                        {p.propertyName}
                      </Link>
                    </Td>
                    <Td label={t('charges.costs')} className="tabular-nums">
                      {money(p.costsMinor, p.currency)}
                    </Td>
                    <Td label={t('charges.charged')} className="tabular-nums">
                      {money(p.chargesMinor, p.currency)}
                    </Td>
                    <Td label={t('charges.netCost')} className="font-medium tabular-nums">
                      {money(p.netMinor, p.currency)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>

      <Card>
        {report.lines.length === 0 ? (
          <p className="text-muted text-sm">{t('charges.none')}</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t('charges.candidate')}</Th>
                <Th>{t('charges.place')}</Th>
                <Th>{t('charges.payer')}</Th>
                <Th>{t('charges.period')}</Th>
                <Th>{t('charges.days')}</Th>
                <Th>{t('charges.rate')}</Th>
                <Th>{t('charges.amount')}</Th>
              </tr>
            </thead>
            <tbody>
              {report.lines.map((l) => (
                <tr key={`${l.stayId}-${l.fromDate}`}>
                  <Td className="font-medium">
                    <Link href={`/candidates/${l.candidateId}/work`} className="hover:text-accent">
                      {l.candidateName}
                    </Link>
                  </Td>
                  <Td label={t('charges.place')}>
                    {l.propertyName} · {t('unit.title', { number: l.unitNumber })} · {t('bed.short', { number: l.bedNumber })}
                  </Td>
                  <Td label={t('charges.payer')}>{t(`payer.${l.payer}`)}</Td>
                  <Td label={t('charges.period')} className="whitespace-nowrap tabular-nums">
                    {formatDate(l.fromDate)} — {formatDate(l.toDate)}
                  </Td>
                  <Td label={t('charges.days')} className="tabular-nums">
                    {l.days} / {report.daysInMonth}
                  </Td>
                  <Td label={t('charges.rate')} className="tabular-nums">
                    {money(l.monthlyMinor, l.currency)}
                  </Td>
                  <Td label={t('charges.amount')} className="font-medium tabular-nums">
                    {money(l.amountMinor, l.currency)}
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
