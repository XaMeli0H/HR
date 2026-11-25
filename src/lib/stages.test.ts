import { describe, expect, it } from 'vitest';
import { STAGES, nextStage, stageIndex } from './stages';

describe('stages', () => {
  it('has nine stages in funnel order', () => {
    expect(STAGES).toHaveLength(9);
    expect(STAGES[0]).toBe('search');
    expect(STAGES[8]).toBe('commission');
    expect(stageIndex('visa_permit')).toBe(3);
  });

  it('moves to the next stage and stops after the last one', () => {
    expect(nextStage('search')).toBe('selection');
    expect(nextStage('working')).toBe('commission');
    expect(nextStage('commission')).toBeNull();
  });
});
