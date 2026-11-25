import { STAGES, type Stage } from '@/lib/stages';
import type { CandidateStatus } from './service';

export type StatusView = { labelKey: CandidateStatus | 'monitoring'; tone: 'accent' | 'success' | 'neutral' | 'danger' };

const TONES = { active: 'accent', archived: 'neutral', rejected: 'danger', withdrawn: 'neutral' } as const;

/**
 * How a status is shown. Display only, the stored status is unchanged: an active
 * candidate on the last stage is "monitoring" (green); everything else keeps its own label and tone.
 */
export function statusView(status: CandidateStatus, stage: Stage): StatusView {
  if (status === 'active' && stage === STAGES[STAGES.length - 1]) return { labelKey: 'monitoring', tone: 'success' };
  return { labelKey: status, tone: TONES[status] };
}
