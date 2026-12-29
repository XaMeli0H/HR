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

const CHARACTERS = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * The beginning of a text, at most `max` long together with `tail`, which is added only when
 * something was cut off. Cut between words, unless a word is so long that little would be
 * left without a part of it, and never inside a character made of several code units.
 */
export function cutText(text: string, max: number, tail = ''): string {
  if (text.length <= max) return text;
  const room = max - tail.length;
  let end = 0;
  for (const { index, segment } of CHARACTERS.segment(text)) {
    if (index + segment.length > room) break;
    end = index + segment.length;
  }
  // The cut may have fallen inside a word: back to the space before it.
  let space = end;
  while (space > 0 && !/\s/.test(text.charAt(space))) space--;
  return text.slice(0, space * 2 >= end ? space : end).trimEnd() + tail;
}

/** Without empty ones and repeats; of two that compare equal the first stays. */
export function distinctByText<T>(items: T[], textOf: (item: T) => string): T[] {
  const seen = new Map<string, T>();
  for (const item of items) {
    const key = foldText(textOf(item));
    if (key && !seen.has(key)) seen.set(key, item);
  }
  return [...seen.values()];
}
