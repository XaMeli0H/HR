/* What the paste screen works out. Runs in the browser: nothing of the server but types. */

import { MAX_TEXT_LENGTH } from './const';
import type { IngestResult } from './ingest';
import { SEPARATOR, splitPasted } from './paste';
import { PASTE_TEXT_MAX } from './pasteSchema';
import { cutText, tidyText, visibleText } from './text';

/**
 * Where the button puts the separator. A field the person has not touched keeps its cursor at the
 * start, and a restored draft would get the line in front of it: there the place is the end.
 */
export function separatorPlace(text: string, touched: boolean, selectionEnd: number): number {
  return touched ? selectionEnd : text.length;
}

/**
 * Puts the separator at the given place, on a line of its own, adding only the line breaks that
 * are missing. The cursor goes to the line after it: what is pasted right behind the hyphens
 * would stop them from being a separator. A text that already ends with one gets no second one.
 */
export function insertSeparator(text: string, at: number): { text: string; caret: number } {
  const before = text.slice(0, at);
  const after = text.slice(at);
  // Asked of the cutter itself: between two words only a separator line makes two adverts.
  const last = text.trimEnd().split('\n').pop();
  if (after.trim() === '' && splitPasted(`a\n${last}\nb`).length === 2) {
    const ended = text.endsWith('\n') ? text : `${text}\n`;
    return { text: ended, caret: ended.length };
  }
  const head = before === '' || before.endsWith('\n') ? before : `${before}\n`;
  const tail = after.startsWith('\n') ? after : `\n${after}`;
  return { text: head + SEPARATOR + tail, caret: head.length + SEPARATOR.length + 1 };
}

/** How many adverts the text holds, and how many of them are too long to be kept whole. */
export function countAdverts(text: string): { count: number; tooLong: number } {
  const parts = splitPasted(text);
  // Cleaned as the service cleans an advert before it measures it.
  const tooLong = parts.filter((part) => tidyText(visibleText(part)).trim().length > MAX_TEXT_LENGTH).length;
  return { count: parts.length, tooLong };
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

export type OutcomeLine = { key: 'added' | 'none' | 'repeats' | 'dropped' | 'similar' | 'cut'; count: number };

/** The lines to show, in order: how many are new comes first, even when none is; other zeros are left out. */
export function pasteOutcome({
  added,
  repeats,
  dropped,
  similar,
  cut,
}: Omit<PasteResult, 'received'>): OutcomeLine[] {
  const rest = (
    [
      { key: 'repeats', count: repeats },
      { key: 'dropped', count: dropped },
      { key: 'similar', count: similar },
      { key: 'cut', count: cut },
    ] as const
  ).filter((line) => line.count > 0);
  return [{ key: added > 0 ? 'added' : 'none', count: added }, ...rest];
}
