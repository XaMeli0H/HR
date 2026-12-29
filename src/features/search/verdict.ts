/**
 * The rule that turns the model's answers into a verdict and a score. The model only
 * answers condition by condition; it is believed as far as its quotes stand in the
 * advert, so it cannot make an advert fit by inventing what it says.
 */
import type { SearchAnswerValue, SearchConditionKind, SearchVerdict } from '@/db/enums';
import type { SearchAnswer, SearchContact } from '@/db/schema';
import { foldText } from './text';

/** A condition as the review saw it. */
export type VerdictCondition = { id: number; kind: SearchConditionKind; text: string };

/** What the model said about one condition, unchecked. */
export type RawAnswer = { conditionId: number; answer: SearchAnswerValue; quote: string | null };

export type Decision = { verdict: SearchVerdict; score: number; answers: SearchAnswer[] };

const MIN_QUOTE = 2;
const MIN_CONTACT = 3;
const MIN_PHONE_DIGITS = 7;
// No number is longer, and a pattern built from an endless chain of digits overflows.
const MAX_PHONE_DIGITS = 20;
const MAX_CONTACT_VALUE = 200;
const MAX_CONTACTS = 10;

// A shorter piece of a quote, or a single word, counts only as whole words: «нет» is not
// in «интернет», nor «можно» in «невозможно».
const WHOLE_WORD_BELOW = 5;

// Only the words are compared: the model adds and drops punctuation and stress marks as it
// copies. «+» and «#» closing a word stay, for «C», «C#» and «C++» are different things.
const words = (text: string) =>
  foldText(text)
    .replace(/\p{M}+/gu, '')
    .replace(
      /(?<=[\p{L}\p{N}])([+#]+)(?![\p{L}\p{N}+#])|[^\p{L}\p{N}]+/gu,
      (_match, sign: string | undefined) => sign ?? ' ',
    )
    .trim();

/** The texts of an advert as quotes are looked up in them, padded to bound the edge words. */
const searchable = (haystacks: readonly string[]) => haystacks.map((h) => ` ${words(h)} `);

const isDigit = (char: string | undefined) => char !== undefined && /\d/.test(char);

/** Where the first occurrence of the piece at or after `from` ends; -1 when there is none. */
function endOfPiece(text: string, part: string, from: number): number {
  const wholeWords = part.length < WHOLE_WORD_BELOW || !part.includes(' ');
  const sought = wholeWords ? ` ${part} ` : part;
  for (let at = text.indexOf(sought, from); at >= 0; at = text.indexOf(sought, at + 1)) {
    // The space closing a whole word is left to open the next piece.
    if (wholeWords) return at + part.length + 1;
    const end = at + part.length;
    // «500 евро» cut out of «1500 евро» is another number.
    const cutsNumber =
      (isDigit(part[0]) && isDigit(text[at - 1])) || (isDigit(part.at(-1)) && isDigit(text[end]));
    if (!cutsNumber) return end;
  }
  return -1;
}

/** Every piece between ellipses has to stand in one and the same text, in the quoted order. */
function standsIn(quote: string | null, texts: readonly string[]): boolean {
  const parts = (quote ?? '')
    .split(/…|\.{3,}/)
    .map(words)
    .filter((part) => part.length >= MIN_QUOTE);
  return (
    parts.length > 0 &&
    texts.some((text) => {
      let from = 0;
      return parts.every((part) => {
        from = endOfPiece(text, part, from);
        return from >= 0;
      });
    })
  );
}

/** True when the words of the quote, at least 2 characters of them, stand in one of the texts. */
export function quoteIsPresent(quote: string | null, haystacks: readonly string[]): boolean {
  return standsIn(quote, searchable(haystacks));
}

function checkAnswer(
  condition: VerdictCondition,
  raw: RawAnswer | undefined,
  texts: readonly string[],
): SearchAnswer {
  const { id: conditionId, kind, text } = condition;
  let answer = raw?.answer ?? 'unknown';
  let quote = raw && standsIn(raw.quote, texts) ? (raw.quote?.trim() ?? null) : null;

  // An unproven yes to an exclude does not reject, but a person has to look: no «fits».
  const doubt = kind === 'exclude' && answer === 'yes' && quote === null;
  // A yes, and the refusal by a must, decide the verdict: unproven they count as not known.
  if (quote === null && (answer === 'yes' || (answer === 'no' && kind === 'must'))) {
    answer = 'unknown';
  }
  if (answer === 'unknown') quote = null;

  return { conditionId, kind, text, answer, quote, ...(doubt ? { doubt } : {}) };
}

export function decideVerdict(
  conditions: readonly VerdictCondition[],
  raw: readonly RawAnswer[],
  haystacks: readonly string[],
  /** whether the advert is what the request is after at all, which no condition may say */
  sought: SearchAnswerValue,
): Decision {
  const texts = searchable(haystacks);
  const rawFor = (id: number) => raw.find((r) => r.conditionId === id);
  const answers = conditions.map((condition) =>
    checkAnswer(condition, rawFor(condition.id), texts),
  );

  const count = (kind: SearchConditionKind) => {
    const ofKind = answers.filter((a) => a.kind === kind);
    return { total: ofKind.length, yes: ofKind.filter((a) => a.answer === 'yes').length };
  };
  const must = count('must');
  const plus = count('plus');
  const minus = count('minus');

  const rejected =
    sought === 'no' ||
    answers.some((a) => (a.kind === 'must' && a.answer === 'no') || (a.kind === 'exclude' && a.answer === 'yes'));
  const doubted = answers.some((a) => a.doubt);
  const verdict = rejected
    ? 'no'
    : sought === 'yes' && !doubted && must.total > 0 && must.yes === must.total
      ? 'fits'
      : 'maybe';

  const mustPart = must.total ? must.yes / must.total : 0;
  // With nothing wished for, the plus part stands halfway: neither earned nor missed.
  const plusPart = plus.total ? plus.yes / plus.total : 0.5;
  const minusPart = minus.total ? minus.yes / minus.total : 0;
  const share = 0.7 * mustPart + 0.3 * plusPart - 0.3 * minusPart;
  const score = Math.round(100 * Math.min(1, Math.max(0, share)));

  return { verdict, score, answers };
}

const PHONE_TYPES: ReadonlySet<SearchContact['type']> = new Set(['phone', 'whatsapp', 'viber']);
// What may stand between two digits of one number.
const PHONE_GAP = String.raw`[\s().\/-]{0,4}`;

/** The form a contact is looked up in; null when it does not stand in the folded text. */
function presentForm({ type, value }: SearchContact, foldedText: string): string | null {
  const folded = foldText(value);
  const digits = folded.replace(/\D/g, '');
  const numeric = !/\p{L}/u.test(folded);
  if (numeric && digits.length < MIN_PHONE_DIGITS) return null;
  // Phones are written with any spacing and brackets, so only the digits are compared.
  // What is not found so, an extension or a second number, is looked up as written.
  if (
    (numeric || PHONE_TYPES.has(type)) &&
    digits.length >= MIN_PHONE_DIGITS &&
    digits.length <= MAX_PHONE_DIGITS
  ) {
    const number = new RegExp(String.raw`(?<!\d)${[...digits].join(PHONE_GAP)}(?!\d)`);
    if (number.test(foldedText)) return digits;
  }
  const bare = folded
    .replace(/^@/, '')
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/^t\.me\//, '')
    .replace(/\/+$/, '');
  // Longer than the text, it cannot stand there, and a pattern that long would overflow.
  if (bare.length < MIN_CONTACT || bare.length > foldedText.length) return null;
  // A part of a longer name or address is somebody else's contact.
  const literal = bare.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  // «petrov@…» is not the address in «ivan.petrov@…»; a word in another script glued to it
  // is not a part of it. Addresses only: a link loses its «www.» here and keeps it in the text.
  const tail = /^[^@/\s]+@/.test(bare) ? String.raw`(?<![a-z0-9_][.+-])` : '';
  const whole = new RegExp(
    String.raw`(?<![\p{L}\p{N}_])${tail}${literal}(?![\p{L}\p{N}_])`,
    'u',
  );
  return whole.test(foldedText) ? bare : null;
}

/** Keeps the contacts that really stand in the text. */
export function keepPresentContacts(
  contacts: readonly SearchContact[],
  text: string,
): SearchContact[] {
  const foldedText = foldText(text);
  const kept = new Map<string, SearchContact>();

  for (const { type, value: rawValue } of contacts) {
    const value = rawValue.trim();
    // Looked up whole: a value cut first would end in the middle of a word.
    const form = presentForm({ type, value }, foldedText);
    if (form === null) continue;
    const key = `${type}:${form}`;
    if (!kept.has(key)) kept.set(key, { type, value: value.slice(0, MAX_CONTACT_VALUE) });
  }

  return [...kept.values()].slice(0, MAX_CONTACTS);
}
