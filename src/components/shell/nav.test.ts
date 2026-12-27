import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import { NAV_GROUPS, NAV_ITEMS } from './nav';

const APP = path.join(process.cwd(), 'src/app/(app)');

describe('the menu', () => {
  // The left menu and the phone's are made of one list: a section lost from it could be opened from neither.
  it('leads to every section of the app and nowhere else', () => {
    const sections = readdirSync(APP).filter((name) => existsSync(path.join(APP, name, 'page.tsx')));
    expect(NAV_ITEMS.map(({ href }) => href).sort()).toEqual(['/', ...sections.map((name) => `/${name}`)].sort());
  });

  // The keys are not checked by TypeScript: a missing text would show up as the key itself.
  it('has a text for every heading and every item', async () => {
    const { nav } = await loadMessages('ru');
    for (const { heading, items } of NAV_GROUPS) {
      if (heading) expect(nav).toHaveProperty(heading, expect.any(String));
      for (const { key } of items) expect(nav).toHaveProperty(key, expect.any(String));
    }
  });
});
