import { describe, expect, it } from 'vitest';
import { parseInput } from '@/lib/action';
import { AUTHOR_NAME_MAX, SOURCE_TITLE_MAX, URL_MAX } from './const';
import { PASTE_TEXT_MAX, pasteSchema } from './pasteSchema';

function errorsOf(input: unknown): Record<string, string> {
  const result = parseInput(pasteSchema, input);
  if (result.ok) throw new Error('expected the input to be refused');
  return result.fieldErrors;
}

describe('pasteSchema', () => {
  it('accepts a good input and trims the optional fields', () => {
    const result = parseInput(pasteSchema, {
      text: ' объявление ',
      sourceTitle: ' Группа ',
      sourceUrl: ' https://t.me/group ',
      authorName: ' Иван ',
    });
    expect(result).toEqual({
      ok: true,
      data: { text: ' объявление ', sourceTitle: 'Группа', sourceUrl: 'https://t.me/group', authorName: 'Иван' },
    });
  });

  it('accepts a form with empty optional fields, and none of them', () => {
    const form = new FormData();
    form.set('text', '');
    form.set('sourceTitle', '');
    form.set('sourceUrl', '  ');
    form.set('authorName', '');
    const result = parseInput(pasteSchema, form);
    expect(result.ok && result.data.sourceUrl).toBeUndefined();
    expect(result.ok).toBe(true);
    expect(parseInput(pasteSchema, { text: 'x' })).toEqual({ ok: true, data: { text: 'x' } });
  });

  it('takes a link whose http is in capitals', () => {
    for (const sourceUrl of ['HTTPS://t.me/group', 'Http://999.md']) {
      expect(parseInput(pasteSchema, { text: 'x', sourceUrl })).toEqual({ ok: true, data: { text: 'x', sourceUrl } });
    }
  });

  it('refuses a link that is not http or https', () => {
    for (const sourceUrl of ['ftp://x', 't.me/group', 'javascript:alert(1)']) {
      expect(errorsOf({ text: 'x', sourceUrl }), sourceUrl).toEqual({ sourceUrl: 'search.errors.urlInvalid' });
    }
  });

  it('takes fields of exactly the limit', () => {
    const result = parseInput(pasteSchema, {
      text: 'a'.repeat(PASTE_TEXT_MAX),
      sourceTitle: 'a'.repeat(SOURCE_TITLE_MAX),
      sourceUrl: 'http://'.padEnd(URL_MAX, 'a'),
      authorName: 'a'.repeat(AUTHOR_NAME_MAX),
    });
    expect(result.ok).toBe(true);
  });

  it('refuses too long fields, naming each', () => {
    expect(
      errorsOf({
        text: 'a'.repeat(PASTE_TEXT_MAX + 1),
        sourceTitle: 'a'.repeat(SOURCE_TITLE_MAX + 1),
        sourceUrl: 'http://'.padEnd(URL_MAX + 1, 'a'),
        authorName: 'a'.repeat(AUTHOR_NAME_MAX + 1),
      }),
    ).toEqual({
      text: 'search.errors.tooLong',
      sourceTitle: 'search.errors.tooLong',
      sourceUrl: 'search.errors.tooLong',
      authorName: 'search.errors.tooLong',
    });
  });
});
