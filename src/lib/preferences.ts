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

/** Client-side: remembers a preference for a year. */
export function savePreference(name: string, value: string): void {
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax`;
}
