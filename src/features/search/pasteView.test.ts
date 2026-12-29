import { describe, expect, it } from 'vitest';
import { createTestDb } from '@/test/db';
import { MAX_TEXT_LENGTH } from './const';
import { ingestPasted } from './ingest';
import { splitPasted } from './paste';
import { PASTE_TEXT_MAX } from './pasteSchema';
import { countAdverts, draftKey, EMPTY_DRAFT, insertSeparator, isFull, pasteOutcome, readDraft, separatorPlace, storedDraft } from './pasteView';

/** Inserts at the `|` of the text and draws the cursor back into the result. */
function drawn(marked: string): string {
  const { text, caret } = insertSeparator(marked.replace('|', ''), marked.indexOf('|'));
  return `${text.slice(0, caret)}|${text.slice(caret)}`;
}

describe('insertSeparator', () => {
  it('puts the separator on a line of its own and the cursor on the line after it', () => {
    expect(drawn('|')).toBe('---\n|');
    expect(drawn('один |два')).toBe('один \n---\n|два');
    expect(drawn('один|\nдва')).toBe('один\n---\n|два');
    expect(drawn('один\n|\nдва')).toBe('один\n---\n|два');
    expect(drawn('|один')).toBe('---\n|один');
    expect(drawn('один|')).toBe('один\n---\n|');
    expect(drawn('один\n|')).toBe('один\n---\n|');
  });

  it('makes no empty advert when pressed twice', () => {
    const first = insertSeparator('одиндва', 4);
    const second = insertSeparator(first.text, first.caret);
    expect(splitPasted(second.text)).toEqual(['один', 'два']);

    const atEnd = insertSeparator('один', 4);
    expect(splitPasted(insertSeparator(atEnd.text, atEnd.caret).text)).toEqual(['один']);
  });

  it('does not double the separator the text already ends with', () => {
    expect(drawn('один\n---\n|')).toBe('один\n---\n|');
    expect(drawn('один\n---|')).toBe('один\n---\n|');
    expect(drawn('один\n---|\n')).toBe('один\n---\n|');
    expect(drawn('один\n——\n\n|')).toBe('один\n——\n\n|');
  });

  it('takes only a whole separator line for one', () => {
    expect(drawn('цена ---|')).toBe('цена ---\n---\n|');
    expect(drawn('один\n\u200B|')).toBe('один\n\u200B\n---\n|');
  });
});

describe('separatorPlace', () => {
  it('is the end of the text while the field is untouched: its cursor stands at the start by itself', () => {
    expect(separatorPlace('объявление', false, 0)).toBe(10);
    const next = insertSeparator('первое', separatorPlace('первое', false, 0));
    expect(splitPasted(`${next.text}второе`)).toEqual(['первое', 'второе']);
  });

  it('is after what is selected once the field has been touched', () => {
    expect(separatorPlace('объявление', true, 0)).toBe(0);
    expect(separatorPlace('объявление', true, 4)).toBe(4);
  });
});

describe('countAdverts', () => {
  const long = 'а'.repeat(MAX_TEXT_LENGTH + 1);
  const exact = 'б'.repeat(MAX_TEXT_LENGTH);
  // Longer than the limit as pasted, short once cleaned: by wide gaps and by unseen signs.
  const spaced = `Сдаётся квартира${' '.repeat(MAX_TEXT_LENGTH)}в центре города`;
  const hidden = `Ищем повара в ресторан${'\u200B'.repeat(MAX_TEXT_LENGTH)} на полный день`;

  it('counts the adverts and those that will be cut, as the service cuts them', async () => {
    const text = [long, exact, spaced, hidden, `в${long}`].join('\n---\n');
    const result = await ingestPasted(await createTestDb(), { text }, Date.UTC(2026, 0, 15));
    expect(result).toMatchObject({ added: 5, cut: 2 });
    expect(countAdverts(text)).toEqual({ count: 5, tooLong: result.cut });
  });

  it('counts nothing in an empty text', () => {
    expect(countAdverts('')).toEqual({ count: 0, tooLong: 0 });
  });
});

describe('isFull', () => {
  it('counts one sign short of the limit as full: an emoji does not fit into the last place', () => {
    expect(isFull('а'.repeat(PASTE_TEXT_MAX - 2))).toBe(false);
    expect(isFull('а'.repeat(PASTE_TEXT_MAX - 1))).toBe(true);
    expect(isFull('а'.repeat(PASTE_TEXT_MAX))).toBe(true);
  });
});

describe('draft', () => {
  const draft = { text: 'объявление', sourceTitle: 'Группа', sourceUrl: 'https://t.me/g', authorName: 'Ион' };

  it('is kept apart for every room and person', () => {
    const keys = [draftKey(1, 2), draftKey(2, 1), draftKey(1, 1)];
    expect(new Set(keys).size).toBe(3);
  });

  it('is read back as it was stored', () => {
    expect(readDraft(storedDraft(draft))).toEqual(draft);
    expect(readDraft(storedDraft({ ...EMPTY_DRAFT, authorName: 'Ион' }))).toEqual({ ...EMPTY_DRAFT, authorName: 'Ион' });
  });

  it('is not stored when every field is empty', () => {
    expect(storedDraft(EMPTY_DRAFT)).toBeNull();
  });

  it('is empty when nothing or nonsense is stored', () => {
    for (const stored of [null, '', '{"text":', 'null', '5', '"text"', '[]']) {
      expect(readDraft(stored), String(stored)).toEqual(EMPTY_DRAFT);
    }
  });

  it('takes only its own fields, and only strings', () => {
    const stored = JSON.stringify({ text: 5, sourceTitle: null, sourceUrl: ['x'], authorName: 'Ион', other: 'x' });
    expect(readDraft(stored)).toStrictEqual({ ...EMPTY_DRAFT, authorName: 'Ион' });
  });

  it('gives no more text than the field takes', () => {
    const stored = JSON.stringify({ text: 'а '.repeat(PASTE_TEXT_MAX) });
    const { text } = readDraft(stored);
    expect(text.length).toBeLessThanOrEqual(PASTE_TEXT_MAX);
    expect(text.length).toBeGreaterThan(PASTE_TEXT_MAX - 3);
  });
});

describe('pasteOutcome', () => {
  const nothing = { added: 0, repeats: 0, dropped: 0, similar: 0, cut: 0 };

  it('leaves out what is zero', () => {
    expect(pasteOutcome({ ...nothing, added: 2 })).toEqual([{ key: 'added', count: 2 }]);
  });

  it('says first that nothing new came', () => {
    expect(pasteOutcome({ ...nothing, repeats: 3, dropped: 1 })).toEqual([
      { key: 'none', count: 0 },
      { key: 'repeats', count: 3 },
      { key: 'dropped', count: 1 },
    ]);
  });

  it('keeps one order', () => {
    expect(pasteOutcome({ added: 5, repeats: 4, dropped: 3, similar: 2, cut: 1 }).map((line) => line.key)).toEqual([
      'added',
      'repeats',
      'dropped',
      'similar',
      'cut',
    ]);
  });
});
