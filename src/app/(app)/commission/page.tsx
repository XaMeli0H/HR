import { HandCoins } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Card, EmptyState, PageHeader } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { AccrualTable } from '@/features/commission/AccrualTable';
import { CommissionFilters } from '@/features/commission/CommissionFilters';
import { CommissionSummary } from '@/features/commission/CommissionSummary';
import { GenerateAccrualsButton } from '@/features/commission/GenerateAccrualsButton';
import { commissionFilterSchema } from '@/features/commission/schema';
import { listAccruals } from '@/features/commission/service';
import { getBaseCurrency } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';
import { monthOf, today } from '@/lib/dates';

export async function generateMetadata() {
  const t = await getTranslations('commission');
  return { title: t('title') };
}

export default async function CommissionPage({ searchParams }: PageProps<'/commission'>) {
  const db = await roomDb();
  await requireUser();
  const todayDate = today();
  const filter = commissionFilterSchema.parse(await searchParams);
  const period = filter.period ?? monthOf(todayDate);
  const [t, baseCurrency, rows] = await Promise.all([
    getTranslations('commission'),
    getBaseCurrency(db),
    listAccruals(db, { period, status: filter.status }),
  ]);
  const accruedBaseMinor = rows.reduce((sum, r) => sum + r.baseAmountMinor, 0);
  const receivedBaseMinor = rows.reduce((sum, r) => sum + (r.status === 'received' ? r.baseAmountMinor : 0), 0);

  return (
    <>
      <PageHeader title={t('title')} actions={<GenerateAccrualsButton />} />
      <CommissionFilters period={period} status={filter.status} />
      <Card className="mb-4">
        <CommissionSummary
          accruedBaseMinor={accruedBaseMinor}
          receivedBaseMinor={receivedBaseMinor}
          baseCurrency={baseCurrency}
        />
      </Card>
      <Card>
        {rows.length === 0 ? (
          <EmptyState icon={<HandCoins className="size-8" aria-hidden />} title={t('emptyFiltered')} />
        ) : (
          <AccrualTable rows={rows} baseCurrency={baseCurrency} today={todayDate} showCandidate />
        )}
      </Card>
    </>
  );
}
