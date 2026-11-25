import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui';
import type { PlacementStatus } from '@/db/enums';

const TONES = { agreed: 'accent', working: 'success', ended: 'neutral', cancelled: 'danger' } as const;

export function PlacementStatusBadge({ status }: { status: PlacementStatus }) {
  const t = useTranslations('placements.statuses');
  return <Badge tone={TONES[status]}>{t(status)}</Badge>;
}
