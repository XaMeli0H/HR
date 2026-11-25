import { cookies } from 'next/headers';
import { SCALE_COOKIE, THEME_COOKIE, toScale, toTheme, type Scale, type Theme } from './preferences';

export async function getPreferences(): Promise<{ theme: Theme; scale: Scale }> {
  const store = await cookies();
  return {
    theme: toTheme(store.get(THEME_COOKIE)?.value),
    scale: toScale(store.get(SCALE_COOKIE)?.value),
  };
}
