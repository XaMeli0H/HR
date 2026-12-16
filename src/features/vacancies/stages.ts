import type { VacancyCandidateStage } from '@/db/enums';

/** Badge colour of each stage of a candidate on a vacancy (shared by server and client components). */
export const STAGE_TONES: Record<VacancyCandidateStage, 'neutral' | 'accent' | 'success' | 'warning' | 'danger'> = {
  proposed: 'neutral',
  sent_to_client: 'accent',
  interview: 'warning',
  approved: 'success',
  hired: 'success',
  rejected: 'danger',
  withdrawn: 'neutral',
};
