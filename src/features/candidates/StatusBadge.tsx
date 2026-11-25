import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui';
import type { Stage } from '@/lib/stages';
import type { CandidateStatus } from './service';
import { statusView } from './statusView';

export function StatusBadge({ status, stage }: { status: CandidateStatus; stage: Stage }) {
  const t = useTranslations('candidates.statuses');
  const view = statusView(status, stage);
  return <Badge tone={view.tone}>{t(view.labelKey)}</Badge>;
}
