/** Candidate stages in their fixed order; labels live in messages (`stages`). */
export const STAGES = [
  'search',
  'selection',
  'employer_agreement',
  'visa_permit',
  'relocation',
  'housing',
  'paperwork',
  'working',
  'commission',
] as const;
export type Stage = (typeof STAGES)[number];

export function stageIndex(stage: Stage): number {
  return STAGES.indexOf(stage);
}

export function nextStage(stage: Stage): Stage | null {
  return STAGES[stageIndex(stage) + 1] ?? null;
}
