import { describe, expect, it } from 'vitest';
import { parseInput } from '@/lib/action';
import {
  BRIEF_FIELD_MAX,
  CONDITION_TEXT_MAX,
  EXTRACT_ITEM_MAX,
  REQUEST_TEXT_MAX,
  REQUEST_TITLE_MAX,
} from './const';
import { requestIdSchema, requestSchema, requestStateSchema } from './requestSchema';

const must = { kind: 'must', text: 'категория B' };
const brief = { looking: 'водители', author: '', geography: 'Германия', languages: '', extract: ['Цена'] };
const valid = {
  kind: 'candidate',
  title: 'Водители',
  text: 'Нужны водители',
  brief,
  language: 'ru',
  vacancyId: null,
  conditions: [must],
};

function errorsOf(input: unknown): Record<string, string> {
  const result = parseInput(requestSchema, input);
  return result.ok ? {} : result.fieldErrors;
}

describe('requestSchema', () => {
  it('trims the texts and fills the defaults', () => {
    const result = parseInput(requestSchema, {
      ...valid,
      title: '  Водители ',
      text: ' Нужны водители  ',
      brief: { looking: ' водители ', author: ' ', geography: ' Германия ', languages: ' de ', extract: [' Цена '] },
      vacancyId: 7,
      conditions: [{ kind: 'must', text: '  категория B ' }, { id: 3, kind: 'plus', text: 'немецкий', origin: 'ai', state: 'off' }],
    });
    expect(result).toEqual({
      ok: true,
      data: {
        ...valid,
        brief: { looking: 'водители', author: '', geography: 'Германия', languages: 'de', extract: ['Цена'] },
        vacancyId: 7,
        conditions: [
          { kind: 'must', text: 'категория B', origin: 'user', state: 'active' },
          { id: 3, kind: 'plus', text: 'немецкий', origin: 'ai', state: 'off' },
        ],
      },
    });
  });

  const long = (n: number) => 'x'.repeat(n + 1);

  it.each([
    ['title', { title: '  ' }, 'search.errors.titleRequired'],
    ['title', { title: long(REQUEST_TITLE_MAX) }, 'search.errors.tooLong'],
    ['text', { text: ' ' }, 'search.errors.textRequired'],
    ['text', { text: long(REQUEST_TEXT_MAX) }, 'search.errors.tooLong'],
    ['brief.looking', { brief: { ...brief, looking: long(BRIEF_FIELD_MAX) } }, 'search.errors.tooLong'],
    ['brief.author', { brief: { ...brief, author: long(BRIEF_FIELD_MAX) } }, 'search.errors.tooLong'],
    ['brief.geography', { brief: { ...brief, geography: long(BRIEF_FIELD_MAX) } }, 'search.errors.tooLong'],
    ['brief.languages', { brief: { ...brief, languages: long(BRIEF_FIELD_MAX) } }, 'search.errors.tooLong'],
    ['brief.extract.0', { brief: { ...brief, extract: [long(EXTRACT_ITEM_MAX)] } }, 'search.errors.tooLong'],
    ['conditions.1.text', { conditions: [must, { kind: 'plus', text: ' ' }] }, 'search.errors.conditionRequired'],
    ['conditions.1.text', { conditions: [must, { kind: 'plus', text: long(CONDITION_TEXT_MAX) }] }, 'search.errors.tooLong'],
    ['conditions', { conditions: [] }, 'search.errors.mustRequired'],
    ['conditions', { conditions: [{ ...must, state: 'off' }] }, 'search.errors.mustRequired'],
    ['conditions', { conditions: [{ ...must, kind: 'plus' }] }, 'search.errors.mustRequired'],
    ['conditions', { conditions: Array.from({ length: 31 }, () => must) }, 'search.errors.tooManyConditions'],
  ])('puts the error on %s', (field, patch, key) => {
    expect(errorsOf({ ...valid, ...patch })).toEqual({ [field]: key });
  });

  // They come along with a text copied from a site.
  it.each([
    ['a zero-width space', '\u200b'],
    ['a soft hyphen', '\u00ad'],
    ['a word joiner', '\u2060'],
  ])('takes a text of nothing but %s for an empty one', (_name, unseen) => {
    const input = { ...valid, title: unseen, text: ` ${unseen}${unseen} `, conditions: [must, { kind: 'plus', text: unseen }] };
    expect(errorsOf(input)).toEqual({
      title: 'search.errors.titleRequired',
      text: 'search.errors.textRequired',
      'conditions.1.text': 'search.errors.conditionRequired',
    });
  });

  it('takes the invisible signs out of the words and leaves the rest', () => {
    const input = {
      ...valid,
      title: '\u200bВоди\u00adтели',
      text: 'Нужны водители\u2060\n👨‍🍳 и повара',
      conditions: [{ ...must, text: 'кате\u00adгория B \u200b' }],
    };
    expect(requestSchema.parse(input)).toMatchObject({
      title: 'Водители',
      text: 'Нужны водители\n👨‍🍳 и повара',
      conditions: [{ text: 'категория B' }],
    });
  });

  it.each([
    ['kind', { kind: 'housing' }],
    ['language', { language: 'de' }],
    ['vacancyId', { vacancyId: 0 }],
    ['conditions.0.id', { conditions: [{ ...must, id: 1.5 }] }],
    ['conditions.1.kind', { conditions: [must, { kind: 'maybe', text: 'x' }] }],
    ['conditions.0.origin', { conditions: [{ ...must, origin: 'robot' }] }],
    ['conditions.0.state', { conditions: [{ ...must, state: 'gone' }] }],
  ])('refuses a wrong %s', (field, patch) => {
    expect(errorsOf({ ...valid, ...patch })).toHaveProperty([field], 'common.errors.invalid');
  });

  it('drops empty and repeated things to pull out, keeping the first', () => {
    const extract = ['Цена', '  ', ' цена ', 'Район', ''];
    expect(requestSchema.parse({ ...valid, brief: { ...brief, extract } }).brief.extract).toEqual(['Цена', 'Район']);
  });

  it('counts the things to pull out after dropping the repeats', () => {
    const twelve = Array.from({ length: 12 }, (_, i) => `вещь ${i}`);
    expect(errorsOf({ ...valid, brief: { ...brief, extract: [...twelve, ...twelve] } })).toEqual({});
    expect(errorsOf({ ...valid, brief: { ...brief, extract: [...twelve, 'ещё'] } })).toEqual({
      'brief.extract': 'search.errors.tooLong',
    });
  });
});

describe('requestStateSchema and requestIdSchema', () => {
  it('take an id, and a state from the list', () => {
    expect(requestStateSchema.parse({ id: 1, state: 'paused' })).toEqual({ id: 1, state: 'paused' });
    expect(requestStateSchema.safeParse({ id: 1, state: 'gone' }).success).toBe(false);
    expect(requestIdSchema.parse({ id: 2 })).toEqual({ id: 2 });
    expect(requestIdSchema.safeParse({ id: 0 }).success).toBe(false);
  });
});
