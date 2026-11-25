import { describe, expect, it } from 'vitest';
import { buildTracker, daysOnStage, daysOnStageText } from './tracker';

const DAY = 86_400_000;
// Noon in Chisinau, far from a day boundary.
const T0 = Date.UTC(2026, 5, 10, 9, 0);

const forward = [
  { toStage: 'search', at: T0 },
  { toStage: 'selection', at: T0 + DAY },
  { toStage: 'employer_agreement', at: T0 + 2 * DAY },
  { toStage: 'visa_permit', at: T0 + 3 * DAY },
] as const;

const states = (t: ReturnType<typeof buildTracker>) => t.steps.map((s) => s.state);
const count = (t: ReturnType<typeof buildTracker>, state: string) => states(t).filter((s) => s === state).length;

describe('buildTracker', () => {
  it('marks stages before the current one done, the current one current, the rest upcoming', () => {
    const t = buildTracker('visa_permit', [...forward], T0 + 3 * DAY);
    expect(t.total).toBe(9);
    expect(t.currentIndex).toBe(3);
    expect(t.steps.map((s) => s.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect([count(t, 'done'), count(t, 'current'), count(t, 'upcoming')]).toEqual([3, 1, 5]);
    expect(t.steps.slice(0, 4).map((s) => s.enteredAt)).toEqual(forward.map((h) => h.at));
    expect(t.steps.slice(4).every((s) => s.enteredAt === null)).toBe(true);
  });

  it('a skipped stage is done with no date', () => {
    const t = buildTracker(
      'employer_agreement',
      [
        { toStage: 'search', at: T0 },
        { toStage: 'employer_agreement', at: T0 + DAY },
      ],
      T0 + DAY,
    );
    expect(t.steps[1]).toMatchObject({ state: 'done', enteredAt: null });
    expect(t.steps[2].state).toBe('current');
  });

  it('after a move back the later stage is upcoming but keeps its date, and the current one takes its latest entry', () => {
    const t = buildTracker(
      'visa_permit',
      [
        ...forward,
        { toStage: 'relocation', at: T0 + 4 * DAY },
        { toStage: 'visa_permit', at: T0 + 5 * DAY },
      ],
      T0 + 5 * DAY,
    );
    expect(t.steps[4]).toMatchObject({ state: 'upcoming', enteredAt: T0 + 4 * DAY });
    expect(t.steps[3]).toMatchObject({ state: 'current', enteredAt: T0 + 5 * DAY });
  });

  it('does not depend on the order of the history', () => {
    const history = [...forward, { toStage: 'relocation' as const, at: T0 + 4 * DAY }, { toStage: 'visa_permit' as const, at: T0 + 5 * DAY }];
    const a = buildTracker('visa_permit', history, T0 + 6 * DAY);
    const b = buildTracker('visa_permit', [...history].reverse(), T0 + 6 * DAY);
    expect(b).toEqual(a);
  });

  it('counts whole days on the current stage', () => {
    const history = [{ toStage: 'search' as const, at: T0 }];
    expect(buildTracker('search', history, T0).daysOnCurrent).toBe(0);
    expect(buildTracker('search', history, T0 + 3 * DAY).daysOnCurrent).toBe(3);
  });

  it('has 0 days when the current stage has no history entry', () => {
    expect(buildTracker('selection', [], T0).daysOnCurrent).toBe(0);
  });

  it('first stage: nothing done; last stage: eight done and none upcoming', () => {
    const first = buildTracker('search', [{ toStage: 'search', at: T0 }], T0);
    expect([count(first, 'done'), count(first, 'current'), count(first, 'upcoming')]).toEqual([0, 1, 8]);
    const last = buildTracker('commission', [{ toStage: 'commission', at: T0 }], T0);
    expect(last.currentIndex).toBe(8);
    expect([count(last, 'done'), count(last, 'current'), count(last, 'upcoming')]).toEqual([8, 1, 0]);
  });

  it('counts calendar days in the app zone: a move at 23:30 seen at 00:30 is one day', () => {
    // Chisinau is UTC+3 in summer: 20:30Z = 23:30 local, 21:30Z = 00:30 the next day.
    const moved = Date.UTC(2026, 5, 10, 20, 30);
    const seen = Date.UTC(2026, 5, 10, 21, 30);
    expect(buildTracker('search', [{ toStage: 'search', at: moved }], seen).daysOnCurrent).toBe(1);
    expect(buildTracker('search', [{ toStage: 'search', at: moved }], moved + 20 * 60_000).daysOnCurrent).toBe(0);
  });

  it('the list value (daysOnStage) equals the tracker value for the same instant', () => {
    const moved = Date.UTC(2026, 5, 9, 15, 0); // yesterday 18:00 local
    const seen = Date.UTC(2026, 5, 10, 7, 0); // today 10:00 local
    expect(daysOnStage(moved, seen)).toBe(1);
    expect(buildTracker('search', [{ toStage: 'search', at: moved }], seen).daysOnCurrent).toBe(daysOnStage(moved, seen));
  });

  it('is completed exactly on the last stage', () => {
    expect(buildTracker('commission', [], T0).completed).toBe(true);
    expect(buildTracker('working', [], T0).completed).toBe(false);
    expect(buildTracker('search', [], T0).completed).toBe(false);
  });
});

describe('daysOnStageText', () => {
  const t = (key: string, values?: Record<string, number>) => (values ? `${key}:${values.count}` : key);
  it('says «today» for 0 and the plural days otherwise', () => {
    expect(daysOnStageText(t, 0)).toBe('candidates.daysToday');
    for (const n of [1, 2, 5, 21]) expect(daysOnStageText(t, n)).toBe(`candidates.days:${n}`);
  });
});
