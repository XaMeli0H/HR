import { cookies } from 'next/headers';
import {
  MENU_COOKIE,
  SCALE_COOKIE,
  THEME_COOKIE,
  toMenuCollapsed,
  toScale,
  toTheme,
  type Scale,
  type Theme,
} from './preferences';

export async function getPreferences(): Promise<{ theme: Theme; scale: Scale; menuCollapsed: boolean }> {
  const store = await cookies();
  return {
    theme: toTheme(store.get(THEME_COOKIE)?.value),
    scale: toScale(store.get(SCALE_COOKIE)?.value),
    menuCollapsed: toMenuCollapsed(store.get(MENU_COOKIE)?.value),
  };
}
