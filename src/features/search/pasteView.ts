/* What the paste screen works out. Runs in the browser: nothing of the server but types. */

import { MAX_TEXT_LENGTH, MIN_TEXT_LENGTH } from './const';
import type { IngestResult } from './ingest';
import {
  beginsWithMessage,
  hasWords,
  isCopied,
  isDashes,
  piecesOf,
  SEPARATOR,
  splitPasted,
  stretchesOf,
} from './paste';
import { PASTE_TEXT_MAX } from './pasteSchema';
import { cutText, LINE_BREAK, tidyText, visibleText, writtenLength } from './text';

const isFilled = (lines: string[]) => lines.some((line) => hasWords(line));

/** Are there dashes at the cursor? They are no part of a piece of ordinary text, so there may be no line at all. */
const touchesDashes = (line: string | undefined) => line === undefined || isDashes(line);

/** The text with a line break behind it, unless it is empty or has one. */
const endLine = (text: string) => (text === '' || text.endsWith('\n') ? text : `${text}\n`);

/**
 * Puts the separator at the cursor, on a line of its own, adding only the line breaks that are
 * missing. The cursor goes to the line after it: what is pasted right behind the hyphens would
 * stop them from being a separator. A text that already ends with one gets no second one.
 */
export function insertSeparator(text: string, cursor: number): { text: string; caret: number } {
  // In front of the whole text the line parts nothing; a field nobody put the cursor into has it there.
  const at = cursor || text.length;
  const before = text.slice(0, at);
  const after = text.slice(at);
  const pieces = piecesOf(text);
  if (after.trim() === '' && pieces.length > 1 && !isFilled(pieces[pieces.length - 1].lines)) {
    const ended = endLine(text);
    return { text: ended, caret: ended.length };
  }
  const head = endLine(before);
  // When a separator follows, an empty line is left in front of it for what is pasted next.
  const lines = visibleText(after).split(LINE_BREAK);
  const next = lines.findIndex((line) => line.trim() !== '');
  const breaks = next >= 0 && isDashes(lines[next]) ? Math.max(0, 2 - next) : after.startsWith('\n') ? 0 : 1;
  return { text: head + SEPARATOR + '\n'.repeat(breaks) + after, caret: head.length + SEPARATOR.length + 1 };
}

/**
 * What the field holds after a paste over the selection, with the cursor behind what was pasted; null when the
 * browser may paste as it does. A copied chat and another advert must not get into one piece: the words and the
 * phone of one would go to the other. A separator goes where they would meet.
 */
export function pasteBeside(
  text: string,
  start: number,
  end: number,
  pasted: string,
): { text: string; caret: number } | null {
  const added = pasted.replace(/\r\n?/g, '\n');
  const before = text.slice(0, start);
  const after = text.slice(end);
  const above = piecesOf(before);
  const left = above[above.length - 1];
  // A chat goes on up to a separator: a drawn line does not end it.
  const right = stretchesOf(after)[0];
  const atEnd = !isFilled(left.isChat ? right : piecesOf(after, above)[0].lines);
  const copied = piecesOf(added, above).some((piece) => isCopied(piece));
  // The cursor right in front of a message: what is pasted there would swallow its header.
  const atMessage = hasWords(right[0] ?? '') && beginsWithMessage(right);
  const advert = writtenLength(visibleText(added)) >= MIN_TEXT_LENGTH;
  const partLeft = isFilled(left.lines) && (copied || (advert && isCopied(left) && (atMessage || atEnd)));
  const partRight = isFilled(right) && (copied || atMessage);
  const ended = endLine(before);
  // Right behind the hyphens a text would stop them from being a separator.
  const behindDashes = touchesDashes(left.lines.at(-1)) && (after === '' || after.startsWith('\n'));
  const head = partLeft ? `${ended}${SEPARATOR}\n` : copied || behindDashes ? ended : before;
  const gap = added.endsWith('\n') ? '' : '\n';
  const tail = partRight
    ? `${gap}${SEPARATOR}${after.startsWith('\n') ? '' : '\n'}`
    : touchesDashes(right[0]) && (copied || ended === before) ? gap : '';
  const next = head + added + tail + after;
  if ((head === before && tail === '') || next.length > PASTE_TEXT_MAX) return null;
  return { text: next, caret: head.length + added.length };
}

/** Where a new text differs from the old one: what to select there and what to type over it. */
export function difference(old: string, next: string): { start: number; end: number; typed: string } {
  const shorter = Math.min(old.length, next.length);
  let start = 0;
  while (start < shorter && old[start] === next[start]) start++;
  // Never inside a character of two code units.
  if (/[\uD800-\uDBFF]/.test(old.charAt(start - 1))) start--;
  let tail = 0;
  while (tail < shorter - start && old[old.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  if (tail > 0 && /[\uDC00-\uDFFF]/.test(old.charAt(old.length - tail))) tail--;
  return { start, end: old.length - tail, typed: next.slice(start, next.length - tail) };
}

/* The lines to type times the lines the field then holds: about 0.4 s on an ordinary computer. */
const SLOW_TYPING = 500_000;

/**
 * Is there so much to type that the page would stand still? The browser types line by line, each the slower
 * the more lines the field has.
 */
export function isSlowToType(text: string, typed: string): boolean {
  const lines = (value: string) => value.split('\n').length - 1;
  const added = lines(typed);
  return added * (lines(text) + added) > SLOW_TYPING;
}

/**
 * How many adverts the text holds, how many of them are too long to be kept whole, and whether
 * it was parted as a copied chat, with the writers named in it.
 */
export function countAdverts(text: string): { count: number; tooLong: number; byChat: boolean } {
  const parts = splitPasted(text);
  // Cleaned as the service cleans an advert before it measures it.
  const tooLong = parts.filter((part) => tidyText(visibleText(part.text)).trim().length > MAX_TEXT_LENGTH).length;
  return { count: parts.length, tooLong, byChat: parts.some((part) => part.author !== null) };
}

/** A browser does not put half of an emoji into the last place: a full field may be one sign short. */
export function isFull(text: string): boolean {
  return text.length >= PASTE_TEXT_MAX - 1;
}

/** What is typed into the form and not yet sent. */
export type PasteDraft = { text: string; sourceTitle: string; sourceUrl: string; authorName: string };

export const EMPTY_DRAFT: PasteDraft = { text: '', sourceTitle: '', sourceUrl: '', authorName: '' };

/** The room and the person are in the key: a draft is shown to nobody else at the same computer. */
export function draftKey(roomId: number, userId: number): string {
  return `hr.search.paste.${roomId}.${userId}`;
}

/** The value to store; null when there is nothing to keep. */
export function storedDraft(draft: PasteDraft): string | null {
  return Object.values(draft).some((value) => value !== '') ? JSON.stringify(draft) : null;
}

/** A stored draft as the form takes it: whatever is not one gives empty fields. */
export function readDraft(stored: string | null): PasteDraft {
  let value: unknown = null;
  try {
    value = JSON.parse(stored ?? 'null');
  } catch {
    // not JSON
  }
  const fields = new Map<string, unknown>(typeof value === 'object' && value !== null ? Object.entries(value) : []);
  const field = (name: keyof PasteDraft) => {
    const found = fields.get(name);
    return typeof found === 'string' ? found : '';
  };
  return {
    text: cutText(field('text'), PASTE_TEXT_MAX),
    sourceTitle: field('sourceTitle'),
    sourceUrl: field('sourceUrl'),
    authorName: field('authorName'),
  };
}

/** What came of a paste, as the screen gets it. */
export type PasteResult = Omit<IngestResult, 'sourceId' | 'known'>;

export type OutcomeLine = {
  key: 'added' | 'onlyRescreened' | 'none' | 'repeats' | 'rescreened' | 'dropped' | 'similar' | 'cut';
  count: number;
};

/** The lines to show, in order: how many are new comes first, even when none is; other zeros are left out. */
export function pasteOutcome({ added, ...rest }: Omit<PasteResult, 'received'>): OutcomeLine[] {
  // A bare «nothing new» would hide that some of the repeats are about to be sorted.
  const first = added > 0 ? 'added' : rest.rescreened > 0 ? 'onlyRescreened' : 'none';
  const keys = ['repeats', 'rescreened', 'dropped', 'similar', 'cut'] as const;
  return [
    { key: first, count: added },
    ...keys.map((key) => ({ key, count: rest[key] })).filter((line) => line.count > 0),
  ];
}

/** Is there anything for the program to sort after the paste? */
export function willSort({ added, rescreened }: Pick<PasteResult, 'added' | 'rescreened'>): boolean {
  return added + rescreened > 0;
}
