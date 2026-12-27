import { describe, expect, it } from 'vitest';
import { menuValue, toMenuCollapsed } from './preferences';

describe('the left menu preference', () => {
  it('leaves the menu expanded when nothing was chosen', () => {
    expect(toMenuCollapsed(undefined)).toBe(false);
  });

  it('collapses the menu when the person collapsed it', () => {
    expect(toMenuCollapsed('collapsed')).toBe(true);
  });

  it('collapses the menu for a person who hid it back when it could be hidden', () => {
    expect(toMenuCollapsed('hidden')).toBe(true);
  });

  it('leaves the menu expanded for any other value', () => {
    expect(toMenuCollapsed('')).toBe(false);
    expect(toMenuCollapsed('shown')).toBe(false);
    expect(toMenuCollapsed('true')).toBe(false);
    expect(toMenuCollapsed('COLLAPSED')).toBe(false);
  });

  it('reads back what it wrote', () => {
    expect(toMenuCollapsed(menuValue(true))).toBe(true);
    expect(toMenuCollapsed(menuValue(false))).toBe(false);
  });
});
