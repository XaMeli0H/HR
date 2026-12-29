import { and, desc, eq, inArray, ne, notInArray, or, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { searchItems, searchMatches } from '@/db/schema';
import { EXAMPLES_MAX } from './const';
import { cutText } from './text';

/** The most of one example's text that is shown to the model. */
export const EXAMPLE_TEXT_MAX = 1000;
const REASON_MAX = 300;

export type Example = { good: boolean; reason: string | null; text: string };

/** What the employees' ratings of this request's findings say, disagreements with the program first. */
export async function getExamples(db: Db, requestId: number, limit = EXAMPLES_MAX): Promise<Example[]> {
  const disagreed = or(
    and(eq(searchMatches.rating, 'bad'), inArray(searchMatches.verdict, ['fits', 'maybe'])),
    and(eq(searchMatches.rating, 'good'), or(eq(searchMatches.verdict, 'no'), eq(searchMatches.reason, 'manual'))),
  );
  // Good and bad ones stand in two lines. `case`, because without a verdict `disagreed` is NULL.
  const place = sql`row_number() over (
    partition by ${searchMatches.rating}
    order by case when ${disagreed} then 0 else 1 end, ${searchMatches.ratedAt} desc, ${searchMatches.id} desc
  )`;
  const rows = await db
    .select({
      id: searchMatches.id,
      rating: searchMatches.rating,
      reason: searchMatches.ratingReason,
      text: searchItems.text,
    })
    .from(searchMatches)
    .innerJoin(searchItems, and(eq(searchItems.id, searchMatches.itemId), eq(searchItems.roomId, db.roomId)))
    .where(
      and(
        eq(searchMatches.roomId, db.roomId),
        eq(searchMatches.requestId, requestId),
        ne(searchMatches.rating, 'none'),
        // An advert still to be reviewed would be an example for itself.
        notInArray(searchMatches.state, ['waiting', 'taken']),
        ne(searchItems.text, ''),
      ),
    )
    // The first of each line, the good one before the bad one ('good' sorts after 'bad'), then the second of each.
    .orderBy(place, desc(searchMatches.rating))
    .limit(limit);
  // Not the order of choice: while the set is the same, so is the prompt, to the byte.
  rows.sort((a, b) => a.id - b.id);
  return rows.map(({ rating, reason, text }) => ({
    good: rating === 'good',
    reason: shown(reason, REASON_MAX) || null,
    text: shown(text, EXAMPLE_TEXT_MAX),
  }));
}

/** Contacts go before the cut: it would leave half of a phone, which no longer looks like one. */
const shown = (text: string | null, max: number) => cutText(withoutContacts(text ?? ''), max);

/**
 * A run of nine digits or more. There is no upper limit, because two phones often stand side
 * by side; a date or a price taken for a phone does no harm here, and a missed phone does.
 */
const phone = (start: string, spaces: string) =>
  new RegExp(
    // Between the digits: also invisible characters and the frames of keycap digits.
    String.raw`${start}\p{Nd}(?:[${spaces}()[\]./\p{Pd}\u2212\u20E3\p{Default_Ignorable_Code_Point}]*\p{Nd}){8,}`,
    'gu',
  );

/*
 * A range of prices is the one long run of digits that is kept: in an example turned down as
 * too dear the price is what matters. It is a chain of numbers with a currency right after it.
 * The numbers are checked one by one: one pattern over the whole chain could backtrack for ages.
 * A gap is up to three spaces wide: `tidyText` leaves that many of a longer one.
 */
const RANGE_SIGN = /\p{Zs}{0,3}[-–—/]\p{Zs}{0,3}/u;
// No leading zero and seven digits at most: a phone before a price is not a range of prices.
const PRICE = /^[1-9](?:\d{0,2}(?:(?:\p{Zs}{1,3}|\.)?\d{3})?|(?:(?:\p{Zs}{1,3}|\.)?\d{3}){2})$/u;
const CURRENCY = /\p{Zs}{0,3}(?:[€$£₽₴]|(?:zł|eur|euro|евро|lei|leu|лей|леев|лея|mdl|ron|pln|usd)(?!\p{L})|долл|грн|грив|злот|złot|руб)/iuy;

function beforeCurrency(chain: string, offset: number, text: string): boolean {
  CURRENCY.lastIndex = offset + chain.length;
  return CURRENCY.test(text);
}

function isPriceRange(chain: string, offset: number, text: string): boolean {
  if (!beforeCurrency(chain, offset, text)) return false;
  const numbers = chain.replace(/^\(/, '').split(RANGE_SIGN);
  if (numbers.length < 2 || !numbers.every((number) => PRICE.test(number))) return false;
  // The prices of a range go up, and not a hundredfold. The groups of a phone are whatever they are, so
  // from three numbers on the prices must also be round and start at a hundred or more.
  const values = numbers.map((number) => Number(number.replace(/\D/g, '')));
  return (
    (values.length < 3 || (values[0] >= 100 && values.every((value) => value % 5 === 0))) &&
    values[values.length - 1] < 100 * values[0] &&
    values.every((value, i) => i === 0 || value >= values[i - 1])
  );
}

const unlessPrice = (chain: string, offset: number, text: string) =>
  isPriceRange(chain, offset, text) ? chain : '[contact]';
const unlessBeforeCurrency = (chain: string, offset: number, text: string) =>
  beforeCurrency(chain, offset, text) ? chain : '[contact]';

/** Between the groups of a mobile. */
const GAP = String.raw`(?:[ \t]{1,3}|[./-])`;
/** A Moldovan mobile written without its zero: eight digits, in groups of 2-3-3, 3-2-3 or 4-4. */
const MOBILE = new RegExp(
  String.raw`(?<!\p{Nd}[.,]?)(?:6\d|7[6-9])(?:(?:${GAP}?\d{3}|\d${GAP}\d{2})${GAP}?\d{3}|\d{2}${GAP}\d{4})(?!\p{Nd})`,
  'gu',
);
/** In fours the round ones are two prices, as in "6500-7500", with a currency or without. */
const isRoundPair = (digits: string) =>
  digits.split(/\D+/).every((half) => half.length === 4 && Number(half) % 50 === 0);
/** Mobiles are looked for chain by chain: a part of a price range can look like one. */
const DIGIT_CHAIN = /\p{Nd}(?:[\t\p{Zs}.\p{Pd}/]*\p{Nd})*/gu;
const withoutMobiles = (chain: string, offset: number, text: string) =>
  isPriceRange(chain, offset, text)
    ? chain
    : // The range is looked for once more: a tab may have joined it to the number in the column before.
      chain.replace(MOBILE, (digits: string, at: number) =>
        isRoundPair(digits) || isPriceRange(digits, offset + at, text) ? digits : '[contact]',
      );

type Replace = (text: string) => string;
const hide =
  (pattern: RegExp, replacement = '[contact]'): Replace =>
  (text) =>
    text.replace(pattern, replacement);
const hideUnless =
  (pattern: RegExp, replacer: typeof unlessPrice): Replace =>
  (text) =>
    text.replace(pattern, replacer);

/* In this order: a link can have an `@` or a phone inside. */
const CONTACTS: Replace[] = [
  // Any scheme, `viber://` too. The lookbehind here and in the e-mail only keeps a long word from being rescanned.
  hide(/(?<![a-z])[a-z]+:\/\/\S*|www\.\S+/giu),
  hide(
    /(?<![a-z\d-])(?:(?:t|telegram|wa|m|fb|vk)\.me|chat\.whatsapp\.com|(?:facebook|fb|instagram|vk|messenger)\.com|ok\.ru|viber\.[a-z]+)(?![a-z\d-])\S*/giu,
  ),
  hide(/(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu),
  hide(/@[\p{L}\p{N}_]+(?:[.-][\p{L}\p{N}_]+)*/gu),
  // A name after the name of its messenger, which stays, in any case form. After links and addresses, so they go whole.
  // `(?![a-z])`: or "Instagram" alone would be read as "insta" and the name "gram".
  // A dot only after a short form: after a whole word it ends the sentence.
  // A name ending in a digit takes the digits after it: a label glued to a number ("Tel.069") reads as a name,
  // and the tail of the phone would stay. The cost: a price of five digits or more right after such a name goes too,
  // and so do the digits of a range of small prices ("500-700"), a full date or hours written like "18.00-20.00".
  hide(
    /(?<!\p{L})(telegramm?(?:-?ul|ie)?|телеграмм?(?:а|е|у|ом|і)?|телег(?:[ауеи]|ой)|тг|tg|insta(?:gramm?(?:-?ul|ie)?)?|[иі]нст(?:аграмм?(?:а|е|у|ом|і)?|[аеуі])?|skype(?:-?ul)?|скайп(?:а|е|у|ом|і)?)(?![a-z])((?:(?<=тг|tg|[иі]нст)\.)?\s*(?:[:\-–—]\s*)?)(?=[a-z\d._:]*[a-z])[a-z\d._:]{4,}(?:(?<=\d)(?:[\p{Zs}()[\]./\p{Pd}\u2212\u20E3\p{Default_Ignorable_Code_Point}]*\p{Nd}){5,})?/giu,
    '$1$2[contact]',
  ),
  // Phones within a line come first: otherwise the price on the line above would go with them.
  hideUnless(phone(String.raw`\(?\+?\(?`, String.raw`\p{Zs}`), unlessPrice),
  // Across lines only from a `+` or a zero and not from the middle of a number: prices stand line under line.
  // Nor right before a currency: the zeros of a time or a date on the line above would take the price with them.
  hideUnless(phone(String.raw`(?<!\p{Nd}[\s.,]?)(?:\(?\+\(?|\(?(?=0))`, String.raw`\s`), unlessBeforeCurrency),
  // Last, or it would cut the end off a longer phone.
  hideUnless(DIGIT_CHAIN, withoutMobiles),
];

/** The text without phones, links, e-mail addresses and messenger names. */
export function withoutContacts(text: string): string {
  return CONTACTS.reduce((rest, replace) => replace(rest), text);
}
