import { describe, expect, it } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import { NAV_GROUPS } from './nav';

describe('the left menu', () => {
  // The keys are not checked by TypeScript: a missing text would show up as the key itself.
  it('has a text for every heading and every item', async () => {
    const { nav } = await loadMessages('ru');
    for (const { heading, items } of NAV_GROUPS) {
      if (heading) expect(nav).toHaveProperty(heading, expect.any(String));
      for (const { key } of items) expect(nav).toHaveProperty(key, expect.any(String));
    }
  });
});
