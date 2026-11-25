import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui';
import type { CandidateStatus } from './service';

const TONES = { active: 'accent', archived: 'neutral', rejected: 'danger', withdrawn: 'neutral' } as const;

export function StatusBadge({ status }: { status: CandidateStatus }) {
  const t = useTranslations('candidates.statuses');
  return <Badge tone={TONES[status]}>{t(status)}</Badge>;
}
