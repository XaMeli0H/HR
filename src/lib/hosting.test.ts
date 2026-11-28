import { describe, expect, it } from 'vitest';
import { onVercel } from './hosting';

describe('onVercel', () => {
  it('is true in a Vercel build or function, not on a computer with pulled variables', () => {
    expect(onVercel({})).toBe(false);
    expect(onVercel({ VERCEL: '1' })).toBe(true);
    expect(onVercel({ VERCEL: '1', VERCEL_ENV: 'production' })).toBe(true);
    expect(onVercel({ VERCEL: '1', VERCEL_ENV: 'preview' })).toBe(true);
    expect(onVercel({ VERCEL: '1', VERCEL_ENV: 'development' })).toBe(false);
  });
});
