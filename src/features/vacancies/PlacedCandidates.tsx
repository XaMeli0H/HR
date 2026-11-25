import { Users } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Card, EmptyState } from '@/components/ui';

/** Where the candidates placed on a vacancy are listed; placements arrive in a later task. */
export function PlacedCandidates() {
  const t = useTranslations('vacancies.placed');
  return (
    <Card title={t('title')}>
      <EmptyState icon={<Users className="size-8" aria-hidden />} title={t('empty')} />
    </Card>
  );
}
