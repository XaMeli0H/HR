import { countryCodeByName } from './countries';

/** Countries offered by name in the candidate form; any other one is typed in. */
export const MAIN_COUNTRIES = ['MD', 'RU', 'UA', 'NP'] as const;
/** Value of «another country» / «another source» in the selects. */
export const OTHER = 'other';

export const isMainCountry = (country: string) => (MAIN_COUNTRIES as readonly string[]).includes(country);

/**
 * What is stored for a typed country: the ISO code when the name is a known one in any of the
 * program's languages (it is then shown in the reader's language), otherwise the text itself.
 */
export function countryFromText(text: string): string {
  const name = text.trim();
  return countryCodeByName(name) ?? name;
}

/** Languages a candidate may speak, in the order they are offered. */
export const CANDIDATE_LANGUAGES = ['ru', 'ro', 'en'] as const;
export type CandidateLanguage = (typeof CANDIDATE_LANGUAGES)[number];

/** Parses the stored `ru,en`; unknown parts are dropped, the order is always the same. */
export function parseLanguages(value: string | null | undefined): CandidateLanguage[] {
  const parts = new Set((value ?? '').split(',').map((v) => v.trim()));
  return CANDIDATE_LANGUAGES.filter((l) => parts.has(l));
}

/** Where candidates come from; `referral` is the only one with a translated name. */
export const CANDIDATE_SOURCES = ['Facebook', 'referral', '999.md', 'delucru.md', 'rabota.md'] as const;
export type CandidateSource = (typeof CANDIDATE_SOURCES)[number];

const REFERRAL_WORDS = ['referral', 'recommendation', 'рекомендация', 'recomandare'];

/** The listed source a stored or typed text means; null = the user's own source. */
export function knownSource(text: string | null | undefined): CandidateSource | null {
  const value = text?.trim().toLowerCase();
  if (!value) return null;
  if (REFERRAL_WORDS.includes(value)) return 'referral';
  return CANDIDATE_SOURCES.find((s) => s.toLowerCase() === value) ?? null;
}
