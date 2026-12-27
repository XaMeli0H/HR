import { cookies } from 'next/headers';
import {
  MENU_COOKIE,
  SCALE_COOKIE,
  THEME_COOKIE,
  toMenuHidden,
  toScale,
  toTheme,
  type Scale,
  type Theme,
} from './preferences';

export async function getPreferences(): Promise<{ theme: Theme; scale: Scale; menuHidden: boolean }> {
  const store = await cookies();
  return {
    theme: toTheme(store.get(THEME_COOKIE)?.value),
    scale: toScale(store.get(SCALE_COOKIE)?.value),
    menuHidden: toMenuHidden(store.get(MENU_COOKIE)?.value),
  };
}
