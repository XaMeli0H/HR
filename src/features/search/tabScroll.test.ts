import { describe, expect, it } from 'vitest';
import { tabScrollLeft } from './tabScroll';

// A strip 360 wide; `start` is counted from the beginning of its content.
const strip = (start: number, tabWidth: number, scrollLeft: number) =>
  tabScrollLeft({ width: 360, start, tabWidth, scrollLeft });

describe('tabScrollLeft', () => {
  it('leaves a tab that is seen whole where it is', () => {
    expect(strip(0, 90, 0)).toBe(0);
    expect(strip(270, 90, 0)).toBe(0);
    expect(strip(100, 90, 100)).toBe(100);
  });

  it('brings a tab from beyond the right edge to it', () => {
    expect(strip(400, 90, 0)).toBe(130);
    expect(strip(300, 90, 0)).toBe(30);
  });

  it('brings a tab from beyond the left edge to it', () => {
    expect(strip(0, 90, 130)).toBe(0);
    expect(strip(100, 90, 130)).toBe(100);
  });

  it('shows the beginning of a tab wider than the strip', () => {
    expect(strip(200, 400, 0)).toBe(200);
    expect(strip(200, 400, 250)).toBe(200);
    expect(strip(200, 400, 200)).toBe(200);
  });
});
