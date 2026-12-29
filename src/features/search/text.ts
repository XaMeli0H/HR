// Also the emoji variation selector and the frame of a keycap digit.
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\u20E3]/gu;
const LATIN_DIACRITICS = /(\p{Script=Latin})\p{M}+/gu;
const QUOTES = /[«»“”„‟″]/g;
const APOSTROPHES = /[‘’‚‛′`]/g;
const DASHES = /[‐‑‒–—―−]/g;

/* Folding turns a line break into a space, and a price would run into the phone on the next line. */
export const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;

/* Line breaks of other programs (PowerPoint puts U+000B for Shift+Enter): removing them would glue the lines. */
const OTHER_BREAKS = /[\u000B\u000C\u0085]/g;
/* The blank Braille sign: it looks like a space, and Unicode does not count it as one. */
const BLANK_SIGN = /\u2800/g;
/* What shows nothing: ignorable code points, control characters, halves of a surrogate pair. */
const UNSEEN = /(?![\t\n\r\u200D\uFE0F])[\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cs}]/gu;
/* The two signs some emoji are made with; where they make none, they are unseen too. */
const REPEATED_MARKS = /([\u200D\uFE0F])\1+/g;
const STRAY_MARKS =
  /(?<!\p{Extended_Pictographic})(?!(?<=[0-9#*])\uFE0F\u20E3)\uFE0F|(?<!\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?)\u200D|\u200D(?!\p{Extended_Pictographic})/gu;

/**
 * A text without what a person does not see in it: a command to the model can be hidden there.
 * Only the marks that make an emoji or a keycap stay, one at each place.
 */
export function visibleText(text: string): string {
  return text
    .replace(OTHER_BREAKS, '\n')
    .replace(BLANK_SIGN, ' ')
    .replace(UNSEEN, '')
    .replace(REPEATED_MARKS, '$1')
    .replace(STRAY_MARKS, '');
}

const WIDE_GAP = /[^\S\n\r\u2028\u2029]{4,}/g;
/* Four or more line breaks with nothing but spaces between; CRLF is one break and is never taken apart. */
const TALL_GAP =
  /(?:\r\n|\r(?!\n)|[\n\u2028\u2029])(?:[^\S\n\r\u2028\u2029]*(?:\r\n|\r(?!\n)|[\n\u2028\u2029])){3,}/g;

/**
 * A text without long empty stretches: far below them a person would not look for what the
 * model reads all the same. Spaces go first, or the search for empty lines would take
 * quadratic time on a long run of spaces.
 */
export function tidyText(text: string): string {
  // Not one space: the numbers of two columns would read as one, and the original is not kept.
  return text.replace(WIDE_GAP, '   ').replace(TALL_GAP, '\n\n');
}

/*
 * What a messenger writes on a line of its own instead of a picture or a file: «[ Фото ]», «[ 3 фото ]»,
 * «[ Файл : имя ]».
 */
const MARK = /^\[ (?:\d{1,3} )?([^\p{N}\p{P}]{1,40})(?: : (.{1,200}))? \]$/u;
/*
 * Known by the words: a person puts their own into such brackets too, «[ ПОВАР ]». The English words are from the
 * source of Telegram Desktop (`lang.strings`, the keys `lng_in_dlg_*`), the others are their usual translations.
 * The words for several files are taken from the translations of Telegram (translations.telegram.org), not made up.
 */
const MARK_WORDS = new Set(
  [
    // ru
    ...['фото', 'фотография', 'альбом', 'видео', 'видеосообщение', 'голосовое сообщение', 'аудиофайл', 'файл'],
    ...['стикер', 'контакт', 'геопозиция', 'местоположение', 'опрос', 'история', 'gif'],
    ...['медиафайл', 'медиафайла', 'медиафайлов', 'фотографии', 'фотографий', 'файла', 'файлов'],
    ...['аудиофайла', 'аудиофайлов'],
    // uk
    ...['відео', 'медіа', 'відеоповідомлення', 'голосове повідомлення', 'аудіофайл', 'стікер', 'наліпка'],
    ...['опитування', 'історія', 'розташування', 'файли', 'файлів', 'аудіофайли', 'аудіофайлів'],
    // en
    ...['photo', 'album', 'video', 'video message', 'voice message', 'audio file', 'file', 'sticker', 'contact'],
    ...['location', 'poll', 'story', 'photos', 'videos', 'files', 'audio files', 'media'],
    // ro
    ...['foto', 'fotografie', 'videoclip', 'mesaj video', 'mesaj vocal', 'fișier', 'fișier audio', 'autocolant'],
    ...['locație', 'sondaj', 'poveste', 'poză', 'poze', 'videoclipuri', 'fișiere', 'articol media', 'articole media'],
  ].map((word) => foldText(word)),
);
const PHONE_LIKE = /\d(?:[ ()-]{0,2}\d){8}/;
const FILE_NAME_END = /\.\p{L}[\p{L}\p{N}]{1,4}$/u;

/** Is the line a mark a messenger left, not words of the writer? */
export function isMark(line: string): boolean {
  const found = MARK.exec(line.trim());
  // In front of the word for a sticker stands its emoji.
  if (!found || !MARK_WORDS.has(foldText(found[1].replace(/^\P{L}+/u, '')))) return false;
  const name = found[2] ?? '';
  // A phone behind the colon, unless in the name of a file: somebody put an advert into brackets.
  return !PHONE_LIKE.test(name) || FILE_NAME_END.test(name);
}

/** The text without the lines only a messenger wrote. */
export function withoutMarks(text: string): string {
  // Most adverts have none and are left alone, line breaks and all.
  if (!text.includes('[ ')) return text;
  return text
    .split(LINE_BREAK)
    .filter((line) => !isMark(line))
    .join('\n');
}

/** How much the writer wrote: the measure for what is too short to be an advert. */
export function writtenLength(text: string): number {
  return tidyText(withoutMarks(text)).trim().length;
}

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

/* Made on the first cut: the file goes to the browser too, and an old one has no Intl.Segmenter. */
let characters: Intl.Segmenter | undefined;

/**
 * The beginning of a text, at most `max` long together with `tail`, which is added only when
 * something was cut off. Cut between words, unless a word is so long that little would be
 * left without a part of it, and never inside a character made of several code units.
 */
export function cutText(text: string, max: number, tail = ''): string {
  if (text.length <= max) return text;
  const room = max - tail.length;
  characters ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let end = 0;
  for (const { index, segment } of characters.segment(text)) {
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
