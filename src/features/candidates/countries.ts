/**
 * Countries are stored as ISO 3166-1 alpha-2 codes; names come from
 * Intl.DisplayNames in the current locale.
 */

/** Typical source countries of labour migration to Moldova, shown first. */
export const SOURCE_COUNTRIES = [
  // South Asia
  'IN', 'BD', 'NP', 'PK', 'LK',
  // Southeast and East Asia
  'PH', 'VN', 'ID', 'MM', 'KH', 'LA', 'TH', 'CN',
  // Central Asia and the Caucasus
  'UZ', 'TJ', 'KG', 'KZ', 'TM', 'AZ', 'AM', 'GE',
  // Middle East
  'TR', 'JO', 'EG',
  // Africa
  'NG', 'GH', 'KE', 'ET', 'UG', 'CM', 'SN', 'MA', 'TN', 'ZW',
  // Neighbours
  'UA', 'BY', 'RU',
] as const;

const ALL_CODES = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW ' +
  'BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI ' +
  'FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN ' +
  'IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME ' +
  'MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF ' +
  'PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV ' +
  'SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE ' +
  'YT ZA ZM ZW'
).split(' ');

export type CountryOption = { code: string; name: string };

export function countryName(code: string, locale: string): string {
  // A typed name of a country without a code is stored as it is.
  if (!/^[A-Z]{2}$/.test(code)) return code;
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The ISO code of a country typed by name in Russian, Romanian or English; null when unknown. */
export function countryCodeByName(name: string): string | null {
  const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  const wanted = fold(name);
  if (!wanted) return null;
  for (const locale of ['ru', 'ro', 'en']) {
    const names = new Intl.DisplayNames([locale], { type: 'region' });
    const code = ALL_CODES.find((c) => fold(names.of(c) ?? '') === wanted);
    if (code) return code;
  }
  return null;
}

/** Frequent source countries and the rest of the ISO list, each sorted by name. */
export function countryOptions(locale: string): { frequent: CountryOption[]; other: CountryOption[] } {
  const names = new Intl.DisplayNames([locale], { type: 'region' });
  const collator = new Intl.Collator(locale);
  const option = (code: string) => ({ code, name: names.of(code) ?? code });
  const byName = (a: CountryOption, b: CountryOption) => collator.compare(a.name, b.name);
  const frequent = new Set<string>(SOURCE_COUNTRIES);
  return {
    frequent: SOURCE_COUNTRIES.map(option).sort(byName),
    other: ALL_CODES.filter((c) => !frequent.has(c)).map(option).sort(byName),
  };
}
