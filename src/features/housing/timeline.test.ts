import { describe, expect, it } from 'vitest';
import { clip } from './timeline';

describe('timeline clip', () => {
  const from = '2046-03-01';
  const to = '2046-03-15';
  it('keeps an interval inside the window', () => {
    expect(clip(from, to, '2046-03-03', '2046-03-05')).toEqual({ start: 2, length: 2, cutStart: false, cutEnd: false });
  });
  it('cuts what starts before or runs past the window', () => {
    expect(clip(from, to, '2046-02-20', null)).toEqual({ start: 0, length: 14, cutStart: true, cutEnd: true });
    expect(clip(from, to, '2046-03-10', '2046-03-20')).toEqual({ start: 9, length: 5, cutStart: false, cutEnd: true });
  });
  it('drops what does not meet the window', () => {
    expect(clip(from, to, '2046-02-01', '2046-03-01')).toBeNull();
    expect(clip(from, to, '2046-03-15', null)).toBeNull();
  });
});
