import { createHash } from 'node:crypto';
import { foldText } from './text';

/*
 * Fingerprints by which a repeated advert is recognised without a model. Reposts change
 * the phone, the link, the punctuation; the words stay.
 */

/* Folding turns a line break into a space, and a price would run into the phone on the next line. */
export const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;

type Finder = {
  pattern: RegExp;
  /** the normalised contact */
  read: (match: string) => string;
};

/* In this order, phones after them: each one searches the line with the earlier finds taken out. */
const FINDERS: Finder[] = [
  {
    // Up to the last character that is not punctuation: that belongs to the sentence.
    pattern: /(?:https?:\/\/|www\.|(?<![\p{L}\p{N}-])(?:t|wa)\.me\/)\S*[^\s/.,;:!?)\]}"']/gu,
    read: (match) => `l:${match.replace(/^https?:\/\//, '').replace(/^www\./, '')}`,
  },
  {
    // The lookbehind only keeps a long run without `@` from being rescanned at every character.
    pattern: /(?<![a-z0-9._%+-])[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g,
    read: (match) => `e:${match}`,
  },
  {
    pattern: /(?<![\p{L}\p{N}])@[a-z0-9_]{3,}/gu,
    read: (match) => `h:${match.slice(1)}`,
  },
];

const PHONE_MIN_DIGITS = 9;
const PHONE_MAX_DIGITS = 15;

const DAY = String.raw`(?:0?[1-9]|[12]\d|3[01])`;
const MONTH = String.raw`(?:0?[1-9]|1[0-2])`;
const YEAR = String.raw`(?:19|20)\d{2}`;
const DATE = new RegExp(
  String.raw`(?<!\d)(?:${DAY}([/.-])${MONTH}\1${YEAR}|${YEAR}([/.-])${MONTH}\2${DAY})(?!\d)`,
  'g',
);

/* 1500, 10 000, 1 050 000 */
const ROUND = String.raw`(?:[1-9]\d{0,2}(?: \d{3})* \d[05]0|[1-9]\d*[05]0)`;
const NUMBERS = new RegExp(
  [
    // Dots join digits only after a plus or an area code: elsewhere they stand in dates and prices.
    String.raw`((?<![\d.])(?:\+\d{1,3}|0\d{2,4})(?:\.\d{2,8})+(?!\.?\d))`,
    // A range of prices is matched only to be left alone.
    String.raw`(?<!\d)${ROUND}(?: ?[/-] ?${ROUND})+(?!\d)`,
    // A run of digits. It ends before the hour of a time and does not begin with its minutes: the
    // pay would join them in «17:00 8000-10000», «17.00 8000-10000».
    String.raw`((?<!\d[:.]?)\+?\d(?:[ ()/-]{0,3}\d)*(?!:?\d))`,
  ].join('|'),
  'g',
);

/** Two phones, or a price and a phone, often stand side by side: cuts a run of digits into separate numbers. */
function splitRun(run: string): string[] {
  const numbers: string[] = [];
  let number = '';
  let digits = 0;
  let left = run.replace(/\D/g, '').length;
  let whole = false;
  let international = false;
  let national = false;
  for (const [match, separator, group] of run.matchAll(/(\D*)(\d+)/g)) {
    const ends =
      // the group before was a phone by itself
      whole ||
      (separator.length > 2 && digits >= PHONE_MIN_DIGITS) ||
      // «54/32/9 3/5»: a slash or a wide gap joins groups only after the beginning of a phone
      (/\/|.{3}/.test(separator) && !international && !national) ||
      // a phone written in one go, unless only a country or an area code stands before it
      (group.length >= PHONE_MIN_DIGITS && !(digits <= 5 && (international || (national && !group.startsWith('0'))))) ||
      // the zero a phone begins with; the one in «+49 (0)30» is inside
      (/^0(?:0?[1-9]|$)/.test(group) && left >= PHONE_MIN_DIGITS && (!international || digits >= PHONE_MIN_DIGITS));
    if (number === '' || ends) {
      if (number !== '') numbers.push(number);
      number = '';
      digits = 0;
      international = separator.includes('+') || group.startsWith('00');
      national = /^0\d\d/.test(group);
    }
    number += match;
    digits += group.length;
    left -= group.length;
    whole = group.length >= PHONE_MIN_DIGITS;
  }
  return [...numbers, number];
}

/**
 * A number as long as a phone may be a schedule and the pay: «5/2 1500-2000». What is not certainly a
 * phone stays in the words: losing somebody's new advert is worse than showing the same one twice.
 */
function isCertainPhone(number: string, digits: string): boolean {
  const written = number.replace(/^[^\d+]+/, '');
  return (
    written.startsWith('+') ||
    // 0 and an area code, 00 and a country code: 069…, 00373…
    /^0\d\d/.test(written) ||
    // 0 apart from the area code: 0 69…, 0 (69)…, 0-69…
    /^0\D{1,3}\d{2,3}(?!\d)/.test(written) ||
    // in one go: 37369123456
    /\d{9}/.test(written) ||
    // 8 916 123-45-67, 7 (916) 123-45-67
    (digits.length === 11 && /^[78]\D{0,3}\d{3}(?!\d)/.test(written)) ||
    // 373 69 123 456
    (digits.length === 11 && written.startsWith('373'))
  );
}

/** The contacts of a text, and the text without them. */
function takeContacts(text: string): { contacts: string[]; rest: string } {
  const found = new Set<string>();
  const takePhone = (number: string) => {
    const digits = number.replace(/\D/g, '');
    if (digits.length < PHONE_MIN_DIGITS || digits.length > PHONE_MAX_DIGITS) return number;
    // The same phone is written with the country code, with a zero and with neither.
    found.add(`p:${digits.slice(-8)}`);
    return isCertainPhone(number, digits) ? ' ' : number;
  };
  const lines = text.split(LINE_BREAK).map((line) => {
    let rest = foldText(line);
    for (const { pattern, read } of FINDERS) {
      rest = rest.replace(pattern, (match) => {
        found.add(read(match));
        // Numbers do not join over a line break, so what stood around the contact stays apart.
        return '\n';
      });
    }
    return rest.replace(DATE, '\n$&\n').replace(NUMBERS, (match, dotted?: string, run?: string) => {
      if (dotted !== undefined) return takePhone(dotted);
      return run === undefined ? match : splitRun(run).map(takePhone).join('');
    });
  });
  return { contacts: [...found].sort(), rest: lines.join(' ') };
}

/** The words of a text without its contacts; «C++» and «C#» are different words. */
function wordsOf(rest: string): string {
  return rest.replace(/((?<=\p{L})[+#]+)|[^\p{L}\p{N}]+/gu, (_match, sign?: string) => sign ?? ' ').trim();
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Contacts of a text, normalised, unique, sorted: 'p:<last eight digits>', 'l:<link>', 'e:<email>', 'h:<handle>'. */
export function findContacts(text: string): string[] {
  return takeContacts(text).contacts;
}

/* With fewer characters of words a text may be a mere caption: what is offered is behind its link. */
const FULL_TEXT_LENGTH = 200;
const LINK_TO_PERSON = /^l:(?:t\.me\/\w+(?:\?.*)?$|wa\.me\/)/;

/** Everything an advert is recognised by: looking for the contacts takes long, so all of it comes from one search. */
export function fingerprint(text: string): { textHash: string; contactsHash: string | null; captionLinks: string[] } {
  const { contacts, rest } = takeContacts(text);
  const words = wordsOf(rest);
  const pages = contacts.filter((contact) => contact.startsWith('l:') && !LINK_TO_PERSON.test(contact));
  return {
    // An advert of nothing but contacts must not look the same as every other such advert.
    textHash: sha256(words || foldText(text)),
    contactsHash: contacts.length ? sha256(contacts.join('\n')) : null,
    captionLinks: words.length < FULL_TEXT_LENGTH ? pages : [],
  };
}

/** Fingerprint of the words of a text: contacts, punctuation, case and spacing do not change it. sha256, hex. */
export function textHash(text: string): string {
  return fingerprint(text).textHash;
}

/** Fingerprint of the contacts in a text; null when it has none. sha256, hex. */
export function contactsHash(text: string): string | null {
  return fingerprint(text).contactsHash;
}

/** The links to pages in a text too short to tell the advert by its words; none for a longer one. */
export function captionLinks(text: string): string[] {
  return fingerprint(text).captionLinks;
}
