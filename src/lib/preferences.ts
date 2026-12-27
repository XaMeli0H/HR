/** Interface preferences stored in cookies and applied to <html> by the root layout. */
export const THEMES = ['light', 'dark', 'system'] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_COOKIE = 'hr_theme';

export const SCALES = [80, 90, 100, 110, 120, 130] as const;
export type Scale = (typeof SCALES)[number];
export const SCALE_COOKIE = 'hr_scale';

export function toTheme(value: string | undefined): Theme {
  return THEMES.find((t) => t === value) ?? 'system';
}

export function toScale(value: string | undefined): Scale {
  return SCALES.find((s) => String(s) === value) ?? 100;
}

/** Whether the left menu is collapsed to a strip of icons on this device (from `md` up; a phone has its drawer). */
export const MENU_COOKIE = 'hr_menu';

/** The menu is expanded unless the person collapsed it. `hidden`: the choice of those who hid it when it could be hidden. */
export function toMenuCollapsed(value: string | undefined): boolean {
  return value === 'collapsed' || value === 'hidden';
}

/** What the menu cookie holds for the choice made. */
export function menuValue(collapsed: boolean): string {
  return collapsed ? 'collapsed' : 'expanded';
}

/** Client-side: remembers a preference for a year. */
export function savePreference(name: string, value: string): void {
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax`;
}
