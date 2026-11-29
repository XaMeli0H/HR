import { Users } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Card, EmptyState, Table, Td, Th } from '@/components/ui';
import { formatPercent } from '@/features/placements/format';
import type { PlacementListItem } from '@/features/placements/service';
import { PlacementStatusBadge } from '@/features/placements/StatusBadge';
import { formatDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';

/** The candidates placed on a vacancy, newest placement first. */
export function PlacedCandidates({ placements }: { placements: PlacementListItem[] }) {
  const t = useTranslations('vacancies.placed');
  const tp = useTranslations('placements');
  const locale = useLocale();
  return (
    <Card title={t('title')}>
      {placements.length === 0 ? (
        <EmptyState icon={<Users className="size-8" aria-hidden />} title={t('empty')} />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>{tp('fields.candidate')}</Th>
              <Th>{tp('fields.status')}</Th>
              <Th>{tp('fields.startDate')}</Th>
              <Th className="text-right">{tp('fields.salary')}</Th>
              <Th className="text-right">{tp('fields.commission')}</Th>
            </tr>
          </thead>
          <tbody>
            {placements.map((p) => (
              <tr key={p.id}>
                <Td className="font-medium">
                  <Link href={`/candidates/${p.candidateId}/work`} className="hover:text-accent">
                    {p.candidateName}
                  </Link>
                </Td>
                <Td label={tp('fields.status')}>
                  <PlacementStatusBadge status={p.status} />
                </Td>
                <Td label={tp('fields.startDate')} className="text-muted whitespace-nowrap">{p.startDate ? formatDate(p.startDate) : tp('notSet')}</Td>
                <Td label={tp('fields.salary')} className="text-right whitespace-nowrap">{formatMoney(p.salaryMinor, p.currency, locale)}</Td>
                <Td label={tp('fields.commission')} className="text-right whitespace-nowrap">{formatPercent(p.commissionBps, locale)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}
