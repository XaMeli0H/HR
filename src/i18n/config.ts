export const LOCALES = ['ru', 'ro', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'ru';
export const LOCALE_COOKIE = 'NEXT_LOCALE';

/** One message file per area in every locale: src/messages/<locale>/<namespace>.json */
export const NAMESPACES = [
  'common',
  'nav',
  'auth',
  'settings',
  'stages',
  'candidates',
  'employers',
  'vacancies',
  'placements',
  'expenses',
  'documents',
  'deadlines',
  'contacts',
  'commission',
  'reports',
  'dashboard',
  'rooms',
  'housing',
  'speed',
  'search',
] as const;

export function toLocale(value: string | undefined): Locale {
  return LOCALES.find((l) => l === value) ?? DEFAULT_LOCALE;
}
