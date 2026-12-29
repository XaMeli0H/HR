import { MAX_TEXT_LENGTH, MIN_TEXT_LENGTH } from './const';
import { takeContacts } from './contacts';
import { LINE_BREAK, visibleText, withoutMarks, writtenLength } from './text';

/*
 * The cutting of a paste into adverts. The paste screen counts them with the same function as the
 * server, so nothing of the server may be imported here.
 */

/** The separator line the screen offers. */
export const SEPARATOR = '---';

/** How many dashes a line of nothing else holds. «—» counts for the two hyphens a phone made it of. */
function dashesIn(line: string): number {
  if (!/^[\s–—-]+$/.test(line)) return 0;
  let dashes = 0;
  for (const sign of line) dashes += sign === '—' ? 2 : sign === '–' || sign === '-' ? 1 : 0;
  return dashes;
}

/**
 * Exactly three are put on purpose, by a person or by the screen: they part the text, but a phone goes back over
 * the line where it is known to be of the words above.
 */
const isSeparator = (line: string) => dashesIn(line) === 3;

/** A longer line is drawn: in a message it is an ornament, it parts adverts only in an ordinary paste. */
const isDrawn = (line: string) => dashesIn(line) > 3;

/** How a drawn line is written where it stays in the text. */
const DRAWN_LINE = '————';

/** A line of either kind: a text pasted right beside it would spoil it. */
export const isDashes = (line: string) => dashesIn(line) >= 3;

/** Dashes are not words: a message of nothing else is empty. */
export const hasWords = (line: string) => line.trim() !== '' && !isDashes(line);

function cutAt(lines: string[], isCut: (line: string) => boolean): string[][] {
  const pieces: string[][] = [[]];
  for (const line of lines) {
    if (isCut(line)) pieces.push([]);
    else pieces[pieces.length - 1].push(line);
  }
  return pieces;
}

/** Does the line look like the name of a topic, `[--- … ---]`? What stands below it decides if it is one. */
function isTopic(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith('[---') && trimmed.endsWith('---]');
}

/*
 * A messenger writes the writer and the time in front of every copied message. Adverts are full of times,
 * of dates and of dates without a year, so the brackets must hold a whole date with a time and nothing else.
 */
const NUMBER_DATE = [
  String.raw`\d{1,2}\.\d{1,2}\.(?:\d{4}|\d\d)`,
  String.raw`\d{1,2}/\d{1,2}/(?:\d{4}|\d\d)`,
  String.raw`\d{4}[-./]\d{1,2}[-./]\d{1,2}`,
  String.raw`\d{1,2}-\d{1,2}-\d{4}`,
].join('|');
// 29 декабря 2026 г., 29 dec. 2026, December 29, 2026
const WORD_DATE = [
  String.raw`\d{1,2} \p{L}{3,12}\.?,? \d{4}(?: ?г\.)?`,
  String.raw`\p{L}{3,12}\.? \d{1,2},? \d{4}`,
].join('|');
const TIME = String.raw`\d{1,2}:\d\d(?::\d\d)?(?: ?[ap]\.? ?m\.?)?`;
const GAP = '(?:, ?| )';
const STAMP = new RegExp(
  `^(?:${[
    `(?:${NUMBER_DATE}|${WORD_DATE})${GAP}${TIME}`,
    // After a date in figures the word is a person's: «[29.12.2026 в 10:00] Собеседование: …».
    `(?:${WORD_DATE})${GAP}(?:в|at|la) ${TIME}`,
    `${TIME}${GAP}(?:${NUMBER_DATE}|${WORD_DATE})`,
  ].join('|')})$`,
  'iu',
);
/* Both limits also keep the look at one line short, however long the line is. */
const STAMP_MAX = 40;
const NAME_MAX = 300;

/** What the brackets hold if it is a date with a time: it tells how soon a person wrote what they forgot. */
function stampOf(inside: string): string | null {
  if (inside.length > STAMP_MAX) return null;
  // Spaces of every kind: an American time has a narrow one before AM.
  const stamp = inside.trim().replace(/\s+/g, ' ');
  return STAMP.test(stamp) ? stamp : null;
}

/** A line that begins a message. `rest` is the text on the same line; null when the text stands below. */
type Header = { writer: string; answers: boolean; stamp: string; rest: string | null };

/* An answer names after its writer the one it answers. */
const ANSWERED = /(?:^|\s)(?:в ответ|у відповідь|in reply to|ca răspuns la)\s.*$/u;

function headerOf(name: string, stamp: string, rest: string | null): Header {
  const writer = name.replace(ANSWERED, '');
  return { writer: writer.trim(), answers: writer !== name, stamp, rest };
}

/** `[date time] Name: text`, as Telegram for a computer copies several messages. */
function inlineHeader(line: string): Header | null {
  if (!line.startsWith('[')) return null;
  const close = line.indexOf(']');
  const stamp = line[close + 1] === ' ' ? stampOf(line.slice(1, close)) : null;
  if (stamp === null) return null;
  // Room for the longest name, its colon and the space behind it.
  const colon = /:(?:\s|$)/.exec(line.slice(close + 2, close + 4 + NAME_MAX));
  if (!colon || colon.index > NAME_MAX) return null;
  return headerOf(line.slice(close + 2, close + 2 + colon.index), stamp, line.slice(close + 2 + colon.index + 2));
}

/** `Name, [date time]` on a line of its own, the text below it, as Telegram in a browser copies them. */
function ownLineHeader(line: string): Header | null {
  const trimmed = line.trimEnd();
  if (!trimmed.endsWith(']')) return null;
  const open = trimmed.lastIndexOf('[');
  const stamp = trimmed.slice(open - 2, open) === ', ' ? stampOf(trimmed.slice(open + 1, -1)) : null;
  if (stamp === null) return null;
  const name = trimmed.slice(0, open - 2);
  // A line of a quotation is the writer's text.
  return name.length > NAME_MAX || name.trimStart().startsWith('>') ? null : headerOf(name, stamp, null);
}

/** What each line begins: a message, a topic, or nothing when it is mere text. */
function readHeaders(lines: string[]): (Header | 'topic' | null)[] {
  const headers = new Array<Header | 'topic' | null>(lines.length).fill(null);
  // From the last line up: what a line is depends on what stands below it.
  let below: 'text' | 'inline' | 'own' | null = null;
  let touching = false;
  let overHeader = false;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim() === '') {
      touching = false;
      continue;
    }
    // A person uses such brackets too, so a topic is only what stands right above a message.
    if (overHeader && isTopic(lines[i])) {
      headers[i] = 'topic';
      touching = false;
      overHeader = false;
      continue;
    }
    // A name with a date begins a message when a text is right below it. Nothing or another such line below:
    // a picture without words. Otherwise it is an advert that happens to end in a date.
    const mayBeOwnLine: boolean = below === null || below === 'own' || (below === 'text' && touching);
    const header: Header | null = inlineHeader(lines[i]) ?? (mayBeOwnLine ? ownLineHeader(lines[i]) : null);
    headers[i] = header;
    below = header === null ? 'text' : header.rest === null ? 'own' : 'inline';
    touching = true;
    overHeader = header !== null;
  }
  return headers;
}

/* An answer begins with the words it answers, `> …`: they are somebody else's. */
function withoutQuote(lines: string[]): string[] {
  const own = lines.findIndex((line) => line.trim() !== '' && !/^\s*>(?:\s|$)/.test(line));
  return own < 0 ? [] : lines.slice(own);
}

/** The shares of a text between the drawn lines, without the empty ones. */
function sharesOf(lines: string[]): string[] {
  return cutAt(lines, isDrawn)
    .map((share) => share.join('\n').trim())
    .filter((share) => share !== '');
}

/** A message. Its text is in shares: drawn lines stood between them. */
type Message = { header: Header; newTopic: boolean; shares: string[] };

/** Lines read as a chat. `lead` are those before the first message. */
type Talk = { lead: string[]; messages: Message[] };

function readTalk(lines: string[]): Talk {
  const headers = readHeaders(lines);
  const lead: string[] = [];
  const messages: { header: Header; newTopic: boolean; own: string[] }[] = [];
  let own = lead;
  let newTopic = false;
  lines.forEach((line, i) => {
    const header = headers[i];
    if (header === null) {
      own.push(line);
    } else if (header === 'topic') {
      newTopic = true;
    } else {
      own = header.rest === null ? [] : [header.rest];
      messages.push({ header, newTopic, own });
      newTopic = false;
    }
  });
  return {
    lead,
    messages: messages.map((message) => ({
      header: message.header,
      newTopic: message.newTopic,
      shares: sharesOf(message.header.answers ? withoutQuote(message.own) : message.own),
    })),
  };
}

const beginsWith = ({ lead, messages }: Talk) => messages.length > 0 && !lead.some((line) => hasWords(line));

/** Does the piece begin with a message? */
export function beginsWithMessage(lines: string[]): boolean {
  return beginsWith(readTalk(lines));
}

/** Are the messages a copied chat, not an advert with dates in it? */
function looksLikeChat(talk: Talk): boolean {
  const sent = talk.messages.filter(({ shares }) => shares.length > 0);
  // One line that ends in a date may be a headline: «Концерт, [29.12.2026 19:00]».
  if (beginsWith(talk)) return talk.messages[0].header.rest !== null || sent.length > 1;
  // Selected from the middle of a message. A timetable has such lines too, but short ones or under one name.
  if (new Set(sent.map(({ header }) => header.writer)).size < 2) return false;
  // Pictures without words tell nothing.
  const lengths = sent.map(({ shares }) => writtenLength(shares.join('\n'))).filter((length) => length > 0);
  return lengths.filter((length) => length >= MIN_TEXT_LENGTH).length * 2 > lengths.length;
}

/** Names with dates alone: a separator cut the words off, or these were pictures. */
function isWordless(talk: Talk): boolean {
  return beginsWith(talk) && talk.messages.every(({ shares }) => shares.length === 0);
}

/** A piece of a paste: a chat or one ordinary advert. */
type Piece = { lines: string[]; talk: Talk; isChat: boolean };

/**
 * Was the piece copied from a chat? A single message with its writer on a line of their own is no chat and is not
 * parted, but its header has nothing to do with the texts beside it.
 */
export const isCopied = ({ talk, isChat }: Piece) => isChat || beginsWith(talk);

/** Reads what stands between two separators: what is above it decides what the same lines mean. */
function readStretch(lines: string[], underChat: boolean, underMessage: boolean): Piece[] {
  const talk = readTalk(lines);
  // No headers in the whole, none in its shares.
  if (talk.messages.length === 0) return cutAt(lines, isDrawn).map((share) => ({ lines: share, talk, isChat: false }));
  // Below a single message the text in front of a header is its end: the separator stood inside it.
  const continued = underChat || (underMessage && !beginsWith(talk));
  if (looksLikeChat(talk) || isWordless(talk) || continued) return [{ lines, talk, isChat: true }];
  const pieces: Piece[] = [];
  let start = 0;
  for (const share of cutAt(lines, isDrawn)) {
    const own = readTalk(share);
    if (looksLikeChat(own)) {
      // Here a chat begins: from now on the lines are drawn inside its messages.
      const rest = lines.slice(start);
      return [...pieces, { lines: rest, talk: readTalk(rest), isChat: true }];
    }
    pieces.push({ lines: share, talk: own, isChat: false });
    start += share.length + 1;
  }
  return pieces;
}

/** What stands between the separators of a text, in lines. */
export function stretchesOf(text: string): string[][] {
  // An unseen sign in a separator line must not keep it from being one.
  return cutAt(visibleText(text).split(LINE_BREAK), isSeparator);
}

/** The pieces of a text, those between two separators together. */
function piecesByStretch(text: string, above: Piece[]): Piece[][] {
  let underChat = above.some((piece) => piece.isChat);
  let underMessage = above.some((piece) => isCopied(piece));
  return stretchesOf(text).map((lines) => {
    const pieces = readStretch(lines, underChat, underMessage);
    underChat ||= pieces.some((piece) => piece.isChat);
    underMessage ||= pieces.some(isCopied);
    return pieces;
  });
}

/**
 * What a text is made of: chats and ordinary adverts. `above` is what it stands below: under a chat one header is
 * enough to go on with it.
 */
export function piecesOf(text: string, above: Piece[] = []): Piece[] {
  return piecesByStretch(text, above).flat();
}

/* A name of nothing but signs and dashes names nobody. */
const NAMES_SOMEBODY = /[\p{L}\p{N}\p{Extended_Pictographic}\p{Regional_Indicator}]/u;

/** One advert of a paste. The writer is known only when the copied text itself names them. */
export type PastedPart = { text: string; author: string | null };

/* Somebody else's words: a messenger or a person says so at their beginning, at times in a bracket. */
const FORWARDED = /^\[?\s*(?:Переслано (?:от|из)|Forwarded from|Redirec[țţ]ionat (?:de la|din))[\s:]/;

/** The line that says whose the words below it are; nothing if they are the writer's own. */
function noteOf(text: string): string {
  return FORWARDED.test(text) ? text.slice(0, text.indexOf('\n') + 1) : '';
}

/**
 * An advert being put together. `stamp` is of its last message, `note` of its first one. `isAdvert`: is known to be
 * one, however short. `unread` is not searched yet: the search finds the contacts and counts the words that are not
 * said of a phone.
 */
type Part = {
  writer: string | null;
  stamp: string;
  note: string;
  text: string;
  length: number;
  reachable: boolean;
  hasPhone: boolean;
  otherWords: number;
  isAdvert: boolean;
  unread: string[];
};

function partOf(text: string, writer: string | null = null, stamp = ''): Part {
  const found = { reachable: false, hasPhone: false, otherWords: 0, isAdvert: false };
  return { writer, stamp, note: noteOf(text), text, length: writtenLength(text), ...found, unread: [text] };
}

function join(first: Part, next: Part): void {
  first.stamp = next.stamp;
  first.text += `\n${next.text}`;
  first.length += first.length > 0 && next.length > 0 ? next.length + 1 : next.length;
  first.reachable ||= next.reachable;
  first.hasPhone ||= next.hasPhone;
  first.otherWords += next.otherWords;
  first.unread.push(...next.unread);
}

/*
 * What people write beside a phone, folded; `*` is any ending. Words of adverts are left out on purpose, however
 * alike: «детали» are spare parts, «mobila» is furniture, «канал» is what is advertised.
 * «телефонов» and «телефонів» are neither: «Номера телефонов» is said at a phone, so each counts as a name does.
 */
const PHONE_WORDS = [
  // ru
  'тел телефон(?!ов$|ів$)* моб мобильн* номер* звон* позвон* набер* набир* пиш* напиш* писать контакт* связ* обращ*',
  'подробн*',
  'инфо* запис* вопрос* личк* личн* почт* вайбер* вацап* ватсап* вотсап* телеграм* для или мне нам все при можно',
  // uk, beside what is the same in Russian; «язку» and «яжіться» are what the apostrophe of «зв'язку» leaves
  'дзвон* дзвін* подзвон* передзвон* зателефон* зверта* зверні* докладн* детальн* інф інфо* питанн* питань запитан*',
  'повідомл* пошт* особисті приват звяз* звʼяз* звʼяж* язок язку яжіть* мені можна або',
  // ro
  'tel telefon* mob mobil numar* suna* apel* scrie* contact* detalii* relatii* info* mesaj* privat pentru sau mai din',
  // en
  'phone* call text write message* contact* info* details number mail* email* viber whatsapp telegram for and',
].join(' ');
const SAID_OF_PHONE = new RegExp(`^(?:${PHONE_WORDS.replaceAll('*', '.*').replaceAll(' ', '|')})$`);

/* Words of a deal, folded, whole: one of them makes an advert, though the list above may have it too. */
const DEAL_WORDS = new Set(
  [
    // ru
    'продаю продам продаем продается продаются куплю купим покупаю покупаем сдаю сдам сдаем сдается сдаются сниму',
    'снимем снимаю отдам отдаю отдаем меняю набираем набираю ищу ищем нужен требуется требуются ремонт скупка уроки',
    'репетитор',
    // uk
    'продаємо продається продаються купимо купую купуємо здам здаю здаємо здається здаються зніму знімемо віддам',
    'віддаю міняю набираємо шукаю шукаємо потрібен потрібна потрібні потрібно',
    // ro
    'vand vind vinde vindem vinzare vanzare cumpar cumparam caut cautam angajam angajez inchiriez inchiriem',
    'reparatii reparatie meditatii',
    // en
    'selling buying hiring repair lessons',
  ]
    .join(' ')
    .split(' '),
);

/* The price is said beside a phone too, but in front: «Цена 300 €» is, «Диван, цена 3000» is an advert. */
const OF_PRICE = /^(?:ц[еі]н[аыеиіу]|стоимость|вартість|pret|pretul|price)$/;

/* Shorter ones say nothing of an advert. A sign of money counts as a word: «150 €». */
const WORD = /\p{L}{3,}|\p{Sc}/gu;
/* Letters alone between two spaces are never a piece of a contact. */
const PLAIN_WORD = /(?<!\S)[a-zа-яіїєґ]{3,}(?=[.,:;!?]?(?!\S))/gi;

/**
 * Counts the words that are not said of a phone, up to two: one may be a name, two are of an advert. A word of a
 * deal counts for two. A word of price is not counted where no other word stands before it.
 */
function countOtherWords(text: string, word: RegExp): number {
  let count = 0;
  // Not `matchAll`: it copies the pattern for every text.
  word.lastIndex = 0;
  for (let found = word.exec(text); found && count < 2; found = word.exec(text)) {
    const said = found[0].toLowerCase();
    if (DEAL_WORDS.has(said)) return 2;
    if (count === 0 && OF_PRICE.test(said)) continue;
    if (!SAID_OF_PHONE.test(said)) count++;
  }
  return count;
}

/** Searches a part for contacts. It takes long: only where it decides, and in each message once. */
function search(part: Part, isFound: () => boolean): boolean {
  while (!isFound() && part.unread.length > 0) {
    const text = part.unread.pop()!.slice(0, MAX_TEXT_LENGTH);
    const note = noteOf(text);
    for (const piece of note === '' ? [text] : [note, text.slice(note.length)]) {
      const { contacts, hasPhone, rest } = takeContacts(piece);
      part.reachable ||= contacts.length > 0;
      part.hasPhone ||= hasPhone;
      if (piece !== note && part.otherWords < 2) part.otherWords += countOtherWords(rest, WORD);
    }
  }
  return isFound();
}

const isReachable = (part: Part) => search(part, () => part.reachable);

/** Is there certainly a phone? A link may lead to a map, and a number may be the pay. */
const hasPhone = (part: Part) => search(part, () => part.hasPhone);

/** What is neither, a greeting or a thank-you, is dropped as too short. */
const isAdvertOrContact = (part: Part) => part.length >= MIN_TEXT_LENGTH || isReachable(part);

/** A longer message is an advert of its own, not something a person forgot to write. */
const AFTERTHOUGHT_MAX = 100;

/**
 * A contact sent on its own: a phone, a mail, a link. Beside it may stand anything too short for an advert, or the
 * words people write at a phone and one more, mostly a name: «Звоните: 069 123 456, Мария». A word of a deal is
 * never said at a phone: «Продаю телефон, 069 123 456» is an advert. The note of a forwarded message does not count.
 */
function isBareContact(part: Part): boolean {
  if (part.isAdvert) return false;
  const length = part.length - part.note.length;
  if (length < MIN_TEXT_LENGTH) return isReachable(part);
  if (length >= AFTERTHOUGHT_MAX) return false;
  // Most adverts are known by their first words, without the search.
  if (part.otherWords < 2 && part.unread.length > 0) {
    const plain = countOtherWords(withoutMarks(part.text.slice(part.note.length)), PLAIN_WORD);
    if (plain > 1) part.otherWords = plain;
  }
  return !search(part, () => part.otherWords > 1) && part.reachable;
}

/** May a bare contact be of this advert? Not if it has a phone, nor if the contact is forwarded from another person. */
function mayTake(advert: Part, contact: Part): boolean {
  return !hasPhone(advert) && (contact.note === '' || contact.note === advert.note);
}

/**
 * Joins the phones between two lines, and any other bare contacts, to the adverts above them. Whose they are, only
 * the order tells, and it is a guess: a paste that begins with an advert and ends with a contact has them below the
 * adverts. In any other it is not known, and they stay apart. The guess is wrong where they stand above, but the
 * paste begins with a greeting and ends with one contact more.
 *
 * `stretches` are the parts before any was joined: what the paste ends with may be a part of the advert above by now.
 * A phone that begins a stretch of several parts is of an advert that was not copied: it stays, though the paste may
 * end with it.
 */
function joinPhones(parts: Part[], canMove: (part: Part) => boolean, stretches = [parts]): Part[] {
  if (parts.length < 2 || isBareContact(parts[0])) return parts;
  const last = stretches.flat().findLast(isAdvertOrContact);
  if (!last || !canMove(last) || !isBareContact(last)) return parts;
  const leading = new Set(stretches.filter((stretch) => stretch.length > 1).map(([first]) => first));
  const joined: Part[] = [];
  for (const part of parts) {
    const above = joined.at(-1);
    const mayGo = canMove(part) && !leading.has(part) && isBareContact(part);
    if (above && mayGo && !isBareContact(above) && mayTake(above, part)) {
      join(above, part);
      // Words with a contact below them: it must not be taken for a contact itself and go to the next advert above.
      above.isAdvert = true;
    } else {
      joined.push(part);
    }
  }
  return joined;
}

/** A contact in each of the two: they are adverts of different people. */
function areBothReachable(first: Part, next: Part): boolean {
  return isReachable(next) && isReachable(first);
}

const CLOCK = /(\d{1,2}):(\d\d)(?::(\d\d))?(?: ?([ap])\.? ?m\.?)?/i;

function secondOfDay(stamp: string): number {
  const [, hour, minute, second = 0, half] = CLOCK.exec(stamp) ?? [];
  // 12 AM is midnight, 12 PM is noon.
  const hours = half ? (Number(hour) % 12) + (half.toLowerCase() === 'p' ? 12 : 0) : Number(hour);
  return (hours * 60 + Number(minute)) * 60 + Number(second);
}

/** What a person forgot they write at once; later it is another advert. */
const AFTERTHOUGHT_SECONDS = 10 * 60;

/** Seconds from one message to a later one of the same day; endless for any other two. */
function passed(earlier: string, stamp: string): number {
  if (stamp.replace(CLOCK, '') !== earlier.replace(CLOCK, '')) return Infinity;
  const seconds = secondOfDay(stamp) - secondOfDay(earlier);
  return seconds >= 0 ? seconds : Infinity;
}

/** Is the next message a part of the same advert? `isOnePerson`: behind the name is known to be no channel. */
function continues(first: Part, next: Part, isOnePerson: boolean): boolean {
  if (next.writer === null || next.writer !== first.writer) return false;
  // Behind the name of a channel different people advertise: two contacts are two adverts.
  const mayJoin = () => !areBothReachable(first, next);
  // Whose a forwarded phone is, its note tells: not of the one who forwards it.
  if (next.note !== '' && isBareContact(next)) return mayTake(first, next);
  // People send a phone on its own, after the advert or before it. A forwarded one before it may be of an advert
  // that was not copied.
  if (next.length < MIN_TEXT_LENGTH || isBareContact(next) || (first.note === '' && isBareContact(first))) {
    return isOnePerson || mayJoin();
  }
  return (
    isOnePerson &&
    next.length < AFTERTHOUGHT_MAX &&
    passed(first.stamp, next.stamp) <= AFTERTHOUGHT_SECONDS &&
    !FORWARDED.test(next.text) &&
    mayJoin()
  );
}

/**
 * The same in a chat of one name, a channel. A phone sent on its own mostly stands below its advert; where the
 * phones stand on top, it goes down, to an advert without any contact. A second number stays apart.
 */
function continuesInChannel(above: Part, next: Part, phonesOnTop: boolean): boolean {
  if (next.writer === null || next.writer !== above.writer) return false;
  if (isBareContact(next)) return !phonesOnTop && mayTake(above, next);
  if (next.length < MIN_TEXT_LENGTH) return true;
  return phonesOnTop && isBareContact(above) && !isReachable(next) && mayTake(next, above);
}

/**
 * Do the phones of a channel stand on top of their adverts? Only if the paste begins with one; then each advert
 * without a phone between two of them votes for the one nearer in time.
 *
 * With as many votes for as against, or with none, the ends of the paste decide. An advert at the end has no phone
 * below it, so the phones stand on top, unless the first phone is seen not to be of the first advert: that one has
 * its own, or was sent much later. Then an advert above, which was not copied, has left it here.
 */
function standOnTop(parts: Part[]): boolean {
  const sent = parts.filter(isAdvertOrContact);
  if (sent.length === 0 || !isBareContact(sent[0])) return false;
  let onTop = 0;
  for (let i = 2; i < sent.length; i++) {
    const [top, advert, bottom] = [sent[i - 2], sent[i - 1], sent[i]];
    if (!isBareContact(top) || isBareContact(advert) || !isBareContact(bottom) || hasPhone(advert)) continue;
    const fromTop = passed(top.stamp, advert.stamp);
    const toBottom = passed(advert.stamp, bottom.stamp);
    if (fromTop < toBottom) onTop++;
    if (toBottom < fromTop) onTop--;
  }
  if (onTop !== 0 || isBareContact(sent[sent.length - 1])) return onTop > 0;
  const first = sent.findIndex((part) => !isBareContact(part));
  return !hasPhone(sent[first]) && passed(sent[first - 1].stamp, sent[first].stamp) <= AFTERTHOUGHT_SECONDS;
}

/**
 * Does a phone or a mail stand apart, so that it is not known whether it belongs to the words above it or below it?
 * No words above wait for it, and below are words without a contact and a contact again. A link is mostly of the
 * channel: it counts only on top of a message that does not end with a contact.
 */
function isUnclear(shares: string[]): boolean {
  let waiting = false;
  let phoneApart = false;
  let linkOnTop = false;
  let underLink = false;
  for (const [i, share] of shares.entries()) {
    const { contacts, rest } = takeContacts(share.slice(0, MAX_TEXT_LENGTH));
    if (waiting && contacts.length > 0) {
      if (phoneApart) return true;
      underLink = linkOnTop;
    } else if (contacts.length > 0 && writtenLength(rest) < MIN_TEXT_LENGTH) {
      phoneApart ||= contacts.some((contact) => /^[pe]:/.test(contact));
      linkOnTop ||= i === 0;
    }
    waiting = contacts.length === 0;
  }
  return underLink && waiting;
}

/**
 * The adverts of one message. Contacts in two shares or more make it a collection: each advert ends with the
 * share that has its contact, and what stands below the last contact belongs to the last advert.
 *
 * Words between a phone that stands apart and a contact below may belong to either: phones stand above their
 * adverts or below them. Such a message stays one advert, as it was written.
 */
function advertsOf({ header, shares }: Message): Part[] {
  const adverts: Part[] = [];
  for (const share of shares) {
    const last = adverts.at(-1);
    // Whose the other adverts are is not known: the writer of a collection only put them together.
    const next = partOf(share, last ? null : header.writer, header.stamp);
    if (last && !isReachable(last)) join(last, next);
    else adverts.push(next);
  }
  if (adverts.length > 1 && isUnclear(shares)) {
    const whole = partOf(shares.join(`\n${DRAWN_LINE}\n`), header.writer, header.stamp);
    return [{ ...whole, reachable: true }];
  }
  const tail = adverts[adverts.length - 1];
  // A phone under the last line belongs to an advert which has only a link or a mail above it.
  if (adverts.length > 1 && (!isReachable(tail) || (isBareContact(tail) && !hasPhone(adverts[adverts.length - 2])))) {
    adverts.pop();
    join(adverts[adverts.length - 1], tail);
  }
  return adverts;
}

/** Adds a chat below the parts made so far. `goesOn`: a message with words stands right above the separator. */
function addChat(parts: Part[], { lead, messages }: Talk, goesOn: boolean): void {
  const above = parts.at(-1);
  const shares = sharesOf(lead);
  const rest = partOf(shares.join('\n'));
  // The separator stood inside a message: below it is mostly a phone, and other short words apart would be dropped.
  const isEndOf = (advert: Part) => (isBareContact(rest) ? mayTake(advert, rest) : rest.length < MIN_TEXT_LENGTH);
  if (above && goesOn && shares.length > 0 && isEndOf(above)) {
    join(above, rest);
  } else {
    for (const share of shares) parts.push(partOf(share));
  }
  const manyNames = new Set(messages.map(({ header }) => header.writer)).size > 1;
  // Whether behind the name above the separator is the same person as below it is not known, even with many names.
  let isFirst = true;
  let apart = false;
  const adverts = messages.map((message) => (message.shares.length > 0 ? advertsOf(message) : []));
  // Where the phones of a channel stand is seen only from all of it.
  const phonesOnTop = !manyNames && standOnTop(adverts.flat());
  for (const [i, message] of messages.entries()) {
    apart ||= message.newTopic;
    if (message.shares.length === 0) continue;
    const [first, ...others] = adverts[i];
    const last = parts.at(-1);
    const goes =
      last &&
      !apart &&
      (isFirst || manyNames ? continues(last, first, !isFirst) : continuesInChannel(last, first, phonesOnTop));
    if (last && goes) join(last, first);
    else parts.push(first);
    for (const other of others) parts.push(other);
    isFirst = false;
    apart = false;
  }
}

/** Splits pasted text into adverts at the separator lines and at the beginnings of copied messages. */
export function splitPasted(text: string): PastedPart[] {
  const parts: Part[] = [];
  // Parts of ordinary adverts: only they may go to the part above.
  const ordinary = new Set<Part>();
  const canMove = (part: Part) => ordinary.has(part);
  let goesOn = false;
  // Below a name without words stand the words of that person: they never go to the part above.
  let underName = false;
  // The parts before any was joined.
  const stretches: Part[][] = [];
  for (const pieces of piecesByStretch(text, [])) {
    const start = parts.length;
    for (const piece of pieces) {
      if (piece.isChat) {
        addChat(parts, piece.talk, goesOn);
      } else {
        const advert = piece.lines.join('\n').trim();
        if (advert !== '') {
          const next = partOf(advert);
          if (!underName || parts.length > start) ordinary.add(next);
          parts.push(next);
        }
      }
      goesOn = isCopied(piece) && (piece.talk.messages.at(-1)?.shares.length ?? 0) > 0;
      if (piece.lines.some(hasWords)) underName = piece.talk.messages.at(-1)?.shares.length === 0;
    }
    const stretch = parts.splice(start);
    stretches.push(stretch);
    // First between the drawn lines of one stretch, then in the whole paste.
    for (const part of joinPhones(stretch, canMove)) parts.push(part);
  }
  return joinPhones(parts, canMove, stretches).map(({ text: advert, writer }) => ({
    text: advert,
    author: writer !== null && NAMES_SOMEBODY.test(writer) ? writer : null,
  }));
}
