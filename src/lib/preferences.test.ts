import { describe, expect, it } from 'vitest';
import { menuValue, toMenuHidden } from './preferences';

describe('the left menu preference', () => {
  it('shows the menu when nothing was chosen', () => {
    expect(toMenuHidden(undefined)).toBe(false);
  });

  it('hides the menu when the person hid it', () => {
    expect(toMenuHidden('hidden')).toBe(true);
  });

  it('shows the menu for a value it does not know', () => {
    expect(toMenuHidden('')).toBe(false);
    expect(toMenuHidden('true')).toBe(false);
    expect(toMenuHidden('HIDDEN')).toBe(false);
  });

  it('reads back what it wrote', () => {
    expect(toMenuHidden(menuValue(true))).toBe(true);
    expect(toMenuHidden(menuValue(false))).toBe(false);
  });
});
