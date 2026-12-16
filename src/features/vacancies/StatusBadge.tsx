import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui';
import type { VacancyStatus } from '@/db/enums';

const TONES = {
  new: 'accent',
  in_progress: 'success',
  paused: 'warning',
  closed: 'neutral',
  cancelled: 'danger',
} as const;

export function VacancyStatusBadge({ status }: { status: VacancyStatus }) {
  const t = useTranslations('vacancies.statuses');
  return <Badge tone={TONES[status]}>{t(status)}</Badge>;
}
