import { foldText } from './text';

/*
 * A condition worded as a negation («не посредник») can hardly be proved by a quote: adverts
 * rarely say what their author is not. Among what is not wanted it may also do the opposite of
 * what is meant: «не посредники» there rejects exactly the adverts that say so. The form tells
 * about it in every group and offers the wording without the negation. Used in the browser too.
 */

/* `\b` knows only Latin letters, so words are bounded by hand. */
const START = String.raw`(?<![\p{L}\p{N}])`;
const END = String.raw`(?![\p{L}\p{N}])`;

/* Matched against folded text: no diacritics, single spaces, one kind of apostrophe. */
const WORDS = [
  'не|нет|без|кроме|никаких|никакие',
  'nu|fara|cu exceptia|niciun|nicio|nici',
  String.raw`not|no|non|never|without|except|\p{L}+n't`,
].join('|');
/* «исключительно» means «only»; one «ни» denies nothing by itself («ни разу» aside), two do. */
const NEGATION = new RegExp(
  `${START}(?:(?:${WORDS})${END}|исключ(?!ительн)|ни${END}.*${START}ни${END})`,
  'u',
);

/*
 * Wordings with a negating word that deny nothing: «не менее 3 лет» and «nu mai vechi de 2015»
 * set a bound, «non-stop» means round the clock, «No Frost» names a kind of fridge.
 */
const NEUTRAL = [
  'не (?:менее|меньше|более|больше|старше|младше|моложе|раньше|ранее|позже|позднее|ниже|выше|дороже|дешевле|дальше|ближе)',
  String.raw`nu mai [\p{L}\p{N}]+ (?:de|decat|ca)`,
  String.raw`(?:not?|never|\p{L}+n't) (?:less|more|later|earlier|older|younger|fewer|longer|higher|lower|further)`,
  'non[- ]?stop',
  'no[- ]?frost',
].join('|');
const NEUTRAL_ANYWHERE = new RegExp(`${START}(?:${NEUTRAL})${END}`, 'gu');
const NEUTRAL_LEADING = new RegExp(`^(?:${NEUTRAL})${END}`, 'u');

/* «nu mai fumează» is «no longer»: taking «nu» alone off would leave a different claim. */
const NO_LONGER = new RegExp(`^nu mai${END}`, 'u');

/* What a condition pasted from a list starts with: a bullet, a number («1.5» is not one), a quote. */
const MARKS = /^(?:[\s\p{Pd}•*"'«»“”„‘’]|\d+[.)](?!\d))+/u;
const QUOTE = /["'«»“”„‘’]/u;
const CLOSING_QUOTE = /["'»“”’]$/u;

/* Matched against the text as typed, so the diacritics and apostrophes are listed. */
const LEADING = new RegExp(
  String.raw`^(?:не|нет|без|кроме|никаких|никакие|nu|f[aă]r[aă]|cu\s+excep[tțţ]ia|niciun|nicio|nici|not|no|non|never|without|except|\p{Script=Latin}+n['’‘′]t)${END}[\s\p{Pd}]*`,
  'iu',
);

/* Characters nobody sees: one inside «нет» would leave half of the word in the wording. */
const UNSEEN = /\p{Default_Ignorable_Code_Point}/gu;

/*
 * No ready wording is better than one that says the opposite: with anything below in what is
 * left, turned round as a whole it could exclude exactly the wanted adverts.
 */
/* More than one thought: punctuation, a spaced dash, a conjunction, a slash between words («б/у» is one word). */
const SEVERAL = new RegExp(
  String.raw`[,;:(]|[.!?] \p{L}| --? |\p{L}{2} ?/ ?\p{L}{2}|${START}(?:и|а|но|или|si|ci|dar|sau|and|but|or)${END}`,
  'u',
);

/* A longer remainder is rarely one plain claim: another negation or a clause hides in it. */
const MAX_WORDS = 2;

/* Words that turn a ban into a permission or a preference, or deny a second time. */
const UNSAFE_WORDS = [
  String.raw`никак\p{L}*|только|можно|возможно|обязательн\p{L}*|долж\p{L}*|важен|важна|важно|важны|строго|обязателен|исключительно|никогда|напрямую|подойдет|обучим|ок`,
  'deloc|doar|numai|neaparat|conteaza|posibil|exclusiv|obligatoriu|niciodata|direct',
  'strict|only|just|necessarily|strictly|exclusively|ok',
].join('|');
const UNSAFE = new RegExp(`${START}(?:${UNSAFE_WORDS})${END}`, 'u');

/** Whether a condition is worded as a negation («не посредник», «без агентств»): a quote from an advert can hardly prove one. */
export function looksNegative(text: string): boolean {
  // Folding spells «№» as «no».
  const folded = foldText(text.replaceAll('№', ' '));
  return NEGATION.test(folded.replace(NEUTRAL_ANYWHERE, ' '));
}

/**
 * The wording to reject or lower adverts by: the leading negation taken off («не посредник» →
 * «посредник»). `null` when there is no safe wording: the text does not start with a negation,
 * or what follows it is not surely one short plain claim.
 */
export function withoutNegation(text: string): string | null {
  const typed = text.replace(UNSEEN, '').normalize('NFC').trim();
  const marks = MARKS.exec(typed)?.[0] ?? '';
  let body = typed.slice(marks.length);
  if (QUOTE.test(marks)) body = body.replace(CLOSING_QUOTE, '');

  const folded = foldText(body);
  if (NEUTRAL_LEADING.test(folded) || NO_LONGER.test(folded) || !LEADING.test(body)) return null;

  const rest = body.replace(LEADING, '').trim();
  const words = rest.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
  if (words.length === 0 || words.length > MAX_WORDS || looksNegative(rest)) return null;

  const foldedRest = foldText(rest);
  if (SEVERAL.test(foldedRest) || UNSAFE.test(foldedRest)) return null;
  return rest;
}
