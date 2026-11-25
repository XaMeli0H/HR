import { dayOf, daysBetween } from '@/lib/dates';
import { STAGES, type Stage } from '@/lib/stages';

export type TrackerStep = {
  stage: Stage;
  index: number;
  state: 'done' | 'current' | 'upcoming';
  /** ms of the latest history entry into this stage; null when the candidate never was there. */
  enteredAt: number | null;
};
export type Tracker = {
  steps: TrackerStep[];
  currentIndex: number;
  total: number;
  daysOnCurrent: number;
  /** True exactly when the current stage is the last one: the whole journey is done. */
  completed: boolean;
};

/** Calendar days (in the app time zone) from `since` to `now`, never negative; the one rule for the card and the list. */
export function daysOnStage(since: number, now: number): number {
  return Math.max(0, daysBetween(dayOf(since), dayOf(now)));
}

/** The text of a table cell with days on the stage: «сегодня» for 0, otherwise the plural «N дней». */
export function daysOnStageText(t: (key: string, values?: Record<string, number>) => string, days: number): string {
  return days === 0 ? t('candidates.daysToday') : t('candidates.days', { count: days });
}

/**
 * Parcel-tracking view of the nine stages. The state follows the position
 * relative to the current stage (a skipped stage is done without a date; a
 * stage visited before a move back is upcoming but keeps its date).
 */
export function buildTracker(currentStage: Stage, history: { toStage: Stage; at: number }[], now: number): Tracker {
  const latest = new Map<Stage, number>();
  for (const h of history) {
    const seen = latest.get(h.toStage);
    if (seen === undefined || h.at > seen) latest.set(h.toStage, h.at);
  }
  const currentIndex = STAGES.indexOf(currentStage);
  const steps = STAGES.map((stage, index): TrackerStep => ({
    stage,
    index,
    state: index < currentIndex ? 'done' : index === currentIndex ? 'current' : 'upcoming',
    enteredAt: latest.get(stage) ?? null,
  }));
  const since = steps[currentIndex].enteredAt;
  const daysOnCurrent = since === null ? 0 : daysOnStage(since, now);
  return { steps, currentIndex, total: STAGES.length, daysOnCurrent, completed: currentIndex === STAGES.length - 1 };
}
