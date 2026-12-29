// Also the emoji variation selector and the frame of a keycap digit.
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\u20E3]/gu;
const LATIN_DIACRITICS = /(\p{Script=Latin})\p{M}+/gu;
const QUOTES = /[«»“”„‟″]/g;
const APOSTROPHES = /[‘’‚‛′`]/g;
const DASHES = /[‐‑‒–—―−]/g;

/**
 * A text in the form used for comparing: the stored `folded` column, the check that a
 * quote really is in the advert, the search by words. Wordings a person would call the
 * same fold to the same string — letter case, `ё`/`е`, diacritics of Latin letters
 * (Romanian is written both with and without them), look-alike forms of one character,
 * kinds of quotes and dashes, the amount of whitespace and invisible characters make no
 * difference.
 */
export function foldText(text: string): string {
  return text
    .replace(INVISIBLE, '')
    .normalize('NFKD')
    .replace(LATIN_DIACRITICS, '$1')
    .normalize('NFKC')
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(QUOTES, '"')
    .replace(APOSTROPHES, "'")
    .replace(DASHES, '-')
    .replace(/\s+/g, ' ')
    .trim();
}
