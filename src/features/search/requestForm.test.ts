import { describe, expect, it } from 'vitest';
import { parseInput } from '@/lib/action';
import { CONDITION_TEXT_MAX, CONDITIONS_MAX, REQUEST_TEXT_MAX } from './const';
import type { RequestDraft } from './draft';
import {
  addCondition,
  applyDraft,
  changeConditionText,
  CONDITION_GROUPS,
  conditionNumbers,
  draftWouldErase,
  emptyForm,
  extractItems,
  extractText,
  formErrors,
  formFromRequest,
  fullGroup,
  leftBehind,
  moveCondition,
  negationAdvice,
  parseRequestId,
  priceRange,
  removeCondition,
  requestInput,
  startByHand,
  takeAdvice,
  toggleCondition,
  vacancyText,
  type RequestFormState,
} from './requestForm';
import { requestSchema } from './requestSchema';
import type { RequestWithConditions } from './requests';
import type { SearchCondition, SearchConditionKind } from './types';

function stored(id: number, kind: SearchConditionKind, text: string, rest: Partial<SearchCondition> = {}): SearchCondition {
  return { id, roomId: 1, requestId: 5, kind, text, origin: 'ai', state: 'active', position: 0, createdAt: 0, ...rest };
}

const request: RequestWithConditions = {
  id: 5,
  roomId: 1,
  kind: 'candidate',
  title: 'Водители',
  text: 'Нужны водители',
  brief: {
    looking: 'водители',
    author: 'тот, кто ищет работу',
    geography: 'Германия',
    languages: 'русский',
    extract: ['опыт', 'телефон'],
  },
  language: 'ro',
  vacancyId: 7,
  state: 'active',
  version: 1,
  createdByUserId: 1,
  createdAt: 1,
  updatedAt: 2,
  conditions: [
    stored(11, 'must', 'Ищет работу водителем'),
    stored(12, 'exclude', 'Объявление от агентства', { origin: 'user' }),
    stored(13, 'plus', 'Говорит по-немецки', { state: 'off' }),
  ],
};

const draft: RequestDraft = {
  title: 'Диван в Берлине',
  brief: { looking: 'диван', author: 'тот, кто отдаёт', geography: 'Берлин', languages: '', extract: ['район', 'размер'] },
  conditions: [
    { kind: 'must', text: 'Предлагают диван', origin: 'ai' },
    { kind: 'exclude', text: 'Диван продают', origin: 'ai' },
  ],
};

/** A form with these required conditions, typed by hand. */
function withMusts(...texts: string[]): RequestFormState {
  return texts.reduce<RequestFormState>((form, text) => {
    const next = addCondition(form, 'must');
    return changeConditionText(next, next.nextKey - 1, text);
  }, emptyForm('ru'));
}

const texts = (form: RequestFormState) => form.conditions.map((row) => row.text);
const keys = (form: RequestFormState) => form.conditions.map((row) => row.key);

describe('emptyForm', () => {
  it('has nothing written and explains in the language of the interface', () => {
    const form = emptyForm('en');
    expect(form).toMatchObject({ kind: 'candidate', text: '', title: '', language: 'en', vacancyId: null, conditions: [] });
    expect(Object.values(form.brief)).toEqual(['', '', '', '', '']);
  });
});

describe('formFromRequest', () => {
  it('sends an untouched request back as it is stored', () => {
    const { kind, title, text, brief, language, vacancyId } = request;
    expect(parseInput(requestSchema, requestInput(formFromRequest(request)))).toEqual({
      ok: true,
      data: {
        kind,
        title,
        text,
        brief,
        language,
        vacancyId,
        conditions: [
          { id: 11, kind: 'must', text: 'Ищет работу водителем', origin: 'ai', state: 'active' },
          { id: 12, kind: 'exclude', text: 'Объявление от агентства', origin: 'user', state: 'active' },
          { id: 13, kind: 'plus', text: 'Говорит по-немецки', origin: 'ai', state: 'off' },
        ],
      },
    });
  });

  it('shows «what we are looking for» as empty where the server has put the title in it', () => {
    const filled = { ...request, title: 'Сиделка в Берлин', brief: { ...request.brief, looking: ' Сиделка в Берлин ' } };
    const form = formFromRequest(filled);
    expect(form.brief).toEqual({ ...request.brief, looking: '', extract: 'опыт\nтелефон' });
    // The new title takes its place by itself, and nothing is left of the old one.
    expect(requestInput({ ...form, title: 'Няня в Мюнхен' })).toMatchObject({ title: 'Няня в Мюнхен', brief: { looking: '' } });
  });

  it('leaves what was written there by hand', () => {
    const form = formFromRequest(request);
    expect(requestInput({ ...form, title: 'Курьеры' }).brief.looking).toBe('водители');
  });

  it('after a save keeps the rows where they were and takes the new ids', () => {
    const opened = formFromRequest(request);
    const added = addCondition(removeCondition(opened, opened.conditions[1].key), 'must');
    const sent = changeConditionText(added, added.nextKey - 1, 'Есть категория C');
    const answer = {
      ...request,
      title: 'Водители в Германию',
      conditions: [request.conditions[0], request.conditions[2], stored(14, 'must', 'Есть категория C', { origin: 'user' })],
    };

    const form = formFromRequest(answer, sent);
    expect(keys(form)).toEqual(keys(sent));
    expect(form.conditions.map((row) => row.id)).toEqual([11, 13, 14]);
    expect(form.title).toBe('Водители в Германию');
    expect(keys(form)).not.toContain(addCondition(form, 'must').conditions[3].key);
  });

  it('after a save lets the rows that were left empty go', () => {
    const opened = formFromRequest(request);
    const [first, second, third] = opened.conditions;
    const sent = changeConditionText(opened, first.key, `${first.text}\n`);

    const form = formFromRequest(request, sent);
    expect(form.conditions.map(({ key, id }) => [key, id])).toEqual([
      [first.key, 11],
      [second.key, 12],
      [third.key, 13],
    ]);
    expect(keys(sent)).not.toContain(addCondition(form, 'must').conditions[3].key);
  });
});

describe('applyDraft', () => {
  const before: RequestFormState = { ...formFromRequest(request), text: 'Диван в Берлине бесплатно', kind: 'other' };

  it('replaces the title, the details and the conditions and leaves what the person wrote', () => {
    const form = applyDraft(before, draft);
    expect(form).toMatchObject({ kind: 'other', text: 'Диван в Берлине бесплатно', language: 'ro', title: 'Диван в Берлине' });
    expect(form.brief).toEqual({ ...draft.brief, extract: 'район\nразмер' });
    expect(form.conditions).toMatchObject([
      { kind: 'must', text: 'Предлагают диван', origin: 'ai', state: 'active' },
      { kind: 'exclude', text: 'Диван продают', origin: 'ai', state: 'active' },
    ]);
  });

  it('shows «what we are looking for» as empty where it says the same as the title', () => {
    const form = applyDraft(before, { ...draft, brief: { ...draft.brief, looking: 'Диван в Берлине' } });
    expect(form.brief.looking).toBe('');
    expect(requestInput({ ...form, title: 'Кресло в Берлине' }).brief.looking).toBe('');
  });

  it('gives the new rows keys and no ids of the old ones', () => {
    const form = applyDraft(before, draft);
    expect(new Set([...keys(before), ...keys(form)]).size).toBe(5);
    expect(form.conditions.every((row) => row.id === undefined)).toBe(true);
    expect(keys(form)).not.toContain(addCondition(form, 'plus').conditions[2].key);
  });
});

describe('draftWouldErase', () => {
  it('is true once a title, a detail or a condition is written', () => {
    expect(draftWouldErase(startByHand(emptyForm('ru')))).toBe(false);
    expect(draftWouldErase({ ...emptyForm('ru'), text: 'Нужны водители' })).toBe(false);
    expect(draftWouldErase({ ...emptyForm('ru'), title: 'Водители' })).toBe(true);
    expect(draftWouldErase({ ...emptyForm('ru'), brief: { ...emptyForm('ru').brief, geography: 'Берлин' } })).toBe(true);
    expect(draftWouldErase(withMusts('Категория B'))).toBe(true);
  });
});

describe('startByHand', () => {
  it('opens with one empty required condition', () => {
    expect(startByHand(emptyForm('ru')).conditions).toMatchObject([{ kind: 'must', text: '', origin: 'user', state: 'active' }]);
  });

  it('adds nothing to conditions that are there', () => {
    const form = formFromRequest(request);
    expect(startByHand(form)).toBe(form);
  });
});

describe('the rows of conditions', () => {
  it('keep their keys and texts when one is removed from the middle', () => {
    const form = withMusts('один', 'два', 'три');
    const left = removeCondition(form, form.conditions[1].key);
    expect(texts(left)).toEqual(['один', 'три']);
    expect(keys(left)).toEqual([keys(form)[0], keys(form)[2]]);
    // The key of a removed row is not given out again.
    expect(keys(form)).not.toContain(addCondition(left, 'must').conditions[2].key);
  });

  it('go last into the group they are moved to, as they are', () => {
    const form = formFromRequest(request);
    const [must, exclude, plus] = form.conditions;
    expect(moveCondition(form, must.key, 'plus').conditions).toEqual([exclude, plus, { ...must, kind: 'plus' }]);
  });

  it('stay in place when moved to their own group', () => {
    const form = formFromRequest(request);
    expect(moveCondition(form, form.conditions[0].key, 'must')).toBe(form);
  });

  it('are switched off and on again', () => {
    const form = formFromRequest(request);
    const { key } = form.conditions[0];
    const off = toggleCondition(form, key);
    expect(off.conditions.map((row) => row.state)).toEqual(['off', 'active', 'off']);
    expect(toggleCondition(off, key)).toEqual(form);
  });

  it('are not added past the limit', () => {
    const full = withMusts(...Array.from({ length: CONDITIONS_MAX }, (_, i) => `условие ${i}`));
    expect(addCondition(full, 'plus').conditions).toHaveLength(CONDITIONS_MAX);
  });
});

describe('changeConditionText', () => {
  const form = formFromRequest(request);
  const [ai, own] = form.conditions;

  it('makes a condition of the AI the person’s own, to be stored as a new one', () => {
    expect(changeConditionText(form, ai.key, 'Ищет работу курьером').conditions[0]).toEqual({
      ...ai,
      id: undefined,
      text: 'Ищет работу курьером',
      origin: 'user',
    });
  });

  it('leaves the person’s own condition its id', () => {
    expect(changeConditionText(form, own.key, 'От агентства').conditions[1]).toEqual({ ...own, text: 'От агентства' });
  });

  it('takes the same text for no change', () => {
    expect(changeConditionText(form, ai.key, ai.text).conditions[0]).toEqual(ai);
  });

  it('opens the next row on Enter, also in front of the text', () => {
    for (const typed of [`${ai.text}\n`, `\n${ai.text}`]) {
      const next = changeConditionText(form, ai.key, typed);
      expect(next.conditions).toHaveLength(4);
      expect(next.conditions[0]).toEqual(ai);
      expect(next.conditions[1]).toMatchObject({ kind: 'must', text: '', origin: 'user', state: 'active' });
      expect(next.conditions[1].id).toBeUndefined();
      expect(next.nextKey).toBe(next.conditions[1].key + 1);
    }
  });

  it('does nothing on Enter in an empty row', () => {
    const blank = withMusts('');
    expect(changeConditionText(blank, blank.conditions[0].key, '\n')).toBe(blank);
  });

  it('makes a pasted list a row of each line, next to each other', () => {
    const next = changeConditionText(form, own.key, 'От агентства\r\n\r\nПросят предоплату\nНужен паспорт');
    expect(texts(next)).toEqual([ai.text, 'От агентства', 'Просят предоплату', 'Нужен паспорт', 'Говорит по-немецки']);
    expect(next.conditions.slice(1, 4).every((row) => row.kind === 'exclude')).toBe(true);
    expect(new Set(keys(next)).size).toBe(5);
  });

  it('loses nothing of a list that does not fit', () => {
    const nearly = withMusts(...Array.from({ length: CONDITIONS_MAX - 1 }, (_, i) => `условие ${i}`));
    const next = changeConditionText(nearly, nearly.conditions[0].key, 'раз\nдва\nтри\nчетыре');
    expect(next.conditions).toHaveLength(CONDITIONS_MAX);
    expect(texts(next).slice(0, 3)).toEqual(['раз', 'два три четыре', 'условие 1']);

    const full = changeConditionText(next, next.conditions[2].key, 'условие 1\n');
    expect(texts(full)).toEqual(texts(next));
  });
});

/** A form with a single condition of the AI in it. */
const withOne = (kind: SearchConditionKind, text: string) => formFromRequest({ ...request, conditions: [stored(1, kind, text)] });
const adviceOf = (form: RequestFormState) => negationAdvice(form.conditions[0]);

describe('negationAdvice', () => {
  it('sends a negation out of what is wanted into the group that says the same without it', () => {
    expect(adviceOf(withOne('must', 'не посредник'))).toEqual({ kind: 'exclude', wording: 'посредник' });
    expect(adviceOf(withOne('plus', 'без агентств'))).toEqual({ kind: 'minus', wording: 'агентств' });
  });

  it('leaves it where it is among what is not wanted: only the wording may be the opposite of what is meant', () => {
    expect(adviceOf(withOne('exclude', 'не посредники'))).toEqual({ kind: 'exclude', wording: 'посредники' });
    expect(adviceOf(withOne('minus', 'без опыта'))).toEqual({ kind: 'minus', wording: 'опыта' });
  });

  it('has no wording when the text cannot be turned round as a whole', () => {
    const text = 'Водитель, но не посредник';
    expect(adviceOf(withOne('must', text))).toEqual({ kind: 'exclude', wording: null });
    expect(adviceOf(withOne('plus', text))).toEqual({ kind: 'minus', wording: null });
    expect(adviceOf(withOne('exclude', text))).toEqual({ kind: 'exclude', wording: null });
    expect(adviceOf(withOne('minus', text))).toEqual({ kind: 'minus', wording: null });
  });

  it('is silent about plain conditions in every group', () => {
    for (const kind of CONDITION_GROUPS) expect(adviceOf(withOne(kind, 'Категория B'))).toBeNull();
  });

  it('follows the condition into the group chosen by hand, and the text stays as it was', () => {
    for (const [from, to] of [
      ['must', 'exclude'],
      ['exclude', 'must'],
      ['plus', 'minus'],
      ['minus', 'plus'],
    ] as const) {
      const form = withOne(from, 'без опыта');
      const moved = moveCondition(form, form.conditions[0].key, to);
      expect(texts(moved)).toEqual(['без опыта']);
      expect(adviceOf(moved)).toEqual(adviceOf(withOne(to, 'без опыта')));
      expect(adviceOf(moved)).not.toBeNull();
    }
  });
});

describe('takeAdvice', () => {
  it('moves what is wanted with the offered wording, as the person’s own condition', () => {
    for (const [from, to] of [
      ['must', 'exclude'],
      ['plus', 'minus'],
    ] as const) {
      const form = formFromRequest({ ...request, conditions: [stored(1, from, 'не посредник'), stored(2, from, 'Категория B')] });
      const [negative, plain] = form.conditions;
      const next = takeAdvice(form, negative.key);
      // The row keeps its key: the cursor follows it into the other group.
      expect(next.conditions).toEqual([plain, { ...negative, id: undefined, kind: to, text: 'посредник', origin: 'user' }]);
      expect(negationAdvice(next.conditions[1])).toBeNull();
    }
  });

  it('only rewords what is not wanted, where it stands', () => {
    for (const kind of ['exclude', 'minus'] as const) {
      const form = formFromRequest({ ...request, conditions: [stored(1, kind, 'не посредники'), stored(2, kind, 'Просит аванс')] });
      const [negative, plain] = form.conditions;
      const next = takeAdvice(form, negative.key);
      expect(next.conditions).toEqual([{ ...negative, id: undefined, text: 'посредники', origin: 'user' }, plain]);
      expect(negationAdvice(next.conditions[0])).toBeNull();
    }
  });

  it('leaves alone what it has no wording for', () => {
    const form = withMusts('Водитель, но не посредник', 'Категория B');
    expect(takeAdvice(form, form.conditions[0].key)).toBe(form);
    expect(takeAdvice(form, form.conditions[1].key)).toBe(form);
  });
});

describe('leftBehind', () => {
  const base = formFromRequest(request);
  const [must, exclude, off] = base.conditions;
  const nothing = { conditions: false, details: false };
  const reword = (form: RequestFormState, key: number, text: string) => changeConditionText(form, key, text);

  it('has nothing to say about a form as it was opened, drafted or saved', () => {
    expect(leftBehind(base, base)).toEqual(nothing);
    const drafted = applyDraft(base, draft);
    expect(leftBehind(drafted, drafted)).toEqual(nothing);
    expect(leftBehind(emptyForm('ru'), emptyForm('ru'))).toEqual(nothing);
  });

  it('names the conditions once the description or the kind is another', () => {
    expect(leftBehind({ ...base, text: 'Нужны курьеры' }, base)).toEqual({ conditions: true, details: false });
    expect(leftBehind({ ...base, kind: 'other' }, base)).toEqual({ conditions: true, details: false });
  });

  it('is quiet about the conditions once one of them is changed too', () => {
    const text = 'Нужны курьеры';
    const changed: RequestFormState[] = [
      reword({ ...base, text }, exclude.key, 'Объявление от фирмы'),
      moveCondition({ ...base, text }, exclude.key, 'minus'),
      removeCondition({ ...base, text }, exclude.key),
      toggleCondition({ ...base, text }, exclude.key),
      toggleCondition({ ...base, text }, off.key),
      applyDraft({ ...base, text }, draft),
    ];
    for (const form of changed) expect(leftBehind(form, base).conditions).toBe(false);
  });

  it('does not take for a change of the conditions what changes nothing in the selection', () => {
    const text = 'Нужны курьеры';
    const same: RequestFormState[] = [
      addCondition({ ...base, text }, 'plus'),
      reword({ ...base, text }, exclude.key, ' Объявление  от агентства '),
      reword({ ...base, text }, off.key, 'Говорит по-румынски'),
      { ...base, text, conditions: [off, exclude, must] },
    ];
    for (const form of same) expect(leftBehind(form, base).conditions).toBe(true);
  });

  it('has no conditions to name while there are none at work', () => {
    const blank = emptyForm('ru');
    expect(leftBehind({ ...blank, text: 'Нужны курьеры' }, blank)).toEqual(nothing);
    expect(leftBehind(startByHand({ ...blank, text: 'Нужны курьеры' }), blank)).toEqual(nothing);
    const allOff = { ...base, conditions: [off] };
    expect(leftBehind({ ...allOff, text: 'Нужны курьеры' }, allOff).conditions).toBe(false);
  });

  it('names the details once the title or a required condition is another', () => {
    const changed: RequestFormState[] = [
      { ...base, title: 'Курьеры' },
      reword(base, must.key, 'Ищет работу курьером'),
      moveCondition(base, must.key, 'plus'),
      toggleCondition(base, must.key),
      moveCondition(base, exclude.key, 'must'),
    ];
    for (const form of changed) expect(leftBehind(form, base)).toEqual({ conditions: false, details: true });
  });

  it('is quiet about the details once «what» or «where» is changed too, and about the other groups', () => {
    const form = { ...base, title: 'Курьеры' };
    expect(leftBehind({ ...form, brief: { ...base.brief, looking: 'курьеры' } }, base)).toEqual(nothing);
    expect(leftBehind({ ...form, brief: { ...base.brief, geography: '' } }, base)).toEqual(nothing);
    // Who writes such adverts says nothing about what is looked for and where.
    expect(leftBehind({ ...form, brief: { ...base.brief, author: 'фирма' } }, base).details).toBe(true);
    expect(leftBehind(reword(base, exclude.key, 'Объявление от фирмы'), base)).toEqual(nothing);
  });

  it('has no details to name while both of them are empty', () => {
    const bare = { ...base, brief: { ...base.brief, looking: '', geography: '' } };
    expect(leftBehind({ ...bare, title: 'Курьеры' }, bare)).toEqual(nothing);
    const place = { ...base, brief: { ...base.brief, looking: '' } };
    expect(leftBehind({ ...place, title: 'Курьеры' }, place).details).toBe(true);
  });

  it('takes no notice of spaces and empty lines', () => {
    const lines = { ...base, text: 'Нужны водители\nс опытом' };
    const respaced: RequestFormState = {
      ...reword(lines, must.key, 'Ищет  работу водителем '),
      title: ' Водители ',
      text: '\n  Нужны   водители \r\n\n с опытом\n',
    };
    expect(leftBehind(respaced, lines)).toEqual(nothing);
  });

  it('forgets a change that was taken back', () => {
    const there = { ...reword(base, must.key, 'Ищет работу курьером'), title: 'Курьеры', text: 'Нужны курьеры' };
    expect(leftBehind(there, base)).toEqual({ conditions: false, details: true });
    const back = { ...reword(there, must.key, must.text), title: base.title, text: base.text };
    expect(leftBehind(back, base)).toEqual(nothing);
  });

  it('names both when the text and the title are taken from a vacancy', () => {
    const taken = { ...base, title: 'Курьер', text: 'Вакансия: Курьер' };
    expect(leftBehind(taken, base)).toEqual({ conditions: true, details: true });
  });
});

describe('conditionNumbers', () => {
  it('numbers the rows the way they are seen, group after group', () => {
    const form = addCondition(formFromRequest(request), 'must');
    const [must, exclude, plus, added] = form.conditions;
    const numbers = { [must.key]: 1, [added.key]: 2, [plus.key]: 3, [exclude.key]: 4 };
    expect(conditionNumbers(form.conditions)).toEqual(numbers);
  });
});

describe('fullGroup', () => {
  const row = (i: number) => `условие ${i}`;

  it('is none while there is room', () => {
    expect(fullGroup([])).toBeNull();
    expect(fullGroup(withMusts(...Array.from({ length: CONDITIONS_MAX - 1 }, (_, i) => row(i))).conditions)).toBeNull();
  });

  it('is the group the last condition was added to', () => {
    const nearly = withMusts(...Array.from({ length: CONDITIONS_MAX - 1 }, (_, i) => row(i)));
    expect(fullGroup(addCondition(nearly, 'plus').conditions)).toBe('plus');
    // Enter opens the row in the middle of the list.
    const [first, ...others] = nearly.conditions;
    const rest = others.map((item) => ({ ...item, kind: 'minus' as const }));
    const pushed = changeConditionText({ ...nearly, conditions: [first, ...rest] }, first.key, `${first.text}\n`);
    expect(fullGroup(pushed.conditions)).toBe('must');
    expect(fullGroup(removeCondition(pushed, first.key).conditions)).toBeNull();
  });
});

describe('what to write out of an advert', () => {
  it('is shown one per line and read back', () => {
    expect(extractText(['цена', 'район'])).toBe('цена\nрайон');
    expect(extractItems(extractText(['цена', 'район']))).toEqual(['цена', 'район']);
  });

  it('is read without empty lines and spaces', () => {
    expect(extractItems(' цена \r\n\n  \nрайон города\n')).toEqual(['цена', 'район города']);
    expect(extractItems('')).toEqual([]);
  });
});

describe('vacancyText', () => {
  it('names each part', () => {
    const text = vacancyText(
      [
        { field: 'title', value: 'Водитель' },
        { field: 'requirements', value: 'Категория B\nОпыт от года' },
      ],
      (field) => ({ title: 'Вакансия', requirements: 'Требования' })[field as 'title' | 'requirements'],
    );
    expect(text).toBe('Вакансия: Водитель\nТребования: Категория B\nОпыт от года');
  });

  it('fits a long vacancy into the field, cut between words', () => {
    const text = vacancyText([{ field: 'duties', value: 'развозить заказы '.repeat(400).trim() }], () => 'Обязанности');
    expect(text.length).toBeLessThanOrEqual(REQUEST_TEXT_MAX);
    expect(text).toMatch(/^Обязанности: развозить .*(?:развозить|заказы)…$/);
  });
});

describe('requestInput', () => {
  it('sends new rows without an id and none of the screen’s own keys', () => {
    const added = addCondition(formFromRequest(request), 'minus');
    const input = requestInput(changeConditionText(added, added.nextKey - 1, 'Просит аванс'));
    expect(input.conditions.map((condition) => condition.id)).toEqual([11, 12, 13, undefined]);
    expect(input.conditions.some((condition) => 'key' in condition)).toBe(false);
  });

  it('takes an empty row for no condition', () => {
    const input = requestInput(withMusts('Категория B', ' ', ''));
    expect(input.conditions.map((condition) => condition.text)).toEqual(['Категория B']);
  });
});

describe('formErrors', () => {
  /** What the server would answer to this form, laid out over it. */
  function refused(form: RequestFormState) {
    const result = parseInput(requestSchema, requestInput(form));
    return formErrors(result.ok ? undefined : result.fieldErrors, form.conditions);
  }

  it('puts the error of a condition at its row, also behind an empty one', () => {
    const form = withMusts('Категория B', '', 'x'.repeat(CONDITION_TEXT_MAX + 1));
    const { rows, fields } = refused({ ...form, text: 'Нужны водители', title: '' });
    expect(rows).toEqual({ [form.conditions[2].key]: 'search.errors.tooLong' });
    expect(fields).toEqual({ title: 'search.errors.titleRequired' });
  });

  it('tells a missing required condition from too many of them', () => {
    const good = { ...withMusts('Категория B'), text: 'Нужны водители', title: 'Водители' };
    expect(refused(good)).toEqual({ rows: {}, fields: {} });
    const switchedOff = toggleCondition(good, good.conditions[0].key);
    const leftEmpty = changeConditionText(good, good.conditions[0].key, '');
    for (const form of [switchedOff, leftEmpty]) {
      expect(refused(form)).toEqual({ rows: {}, fields: { must: 'search.errors.mustRequired' } });
    }
    const many = { ...good, conditions: Array.from({ length: CONDITIONS_MAX + 1 }, () => good.conditions[0]) };
    expect(refused(many)).toEqual({ rows: {}, fields: { conditions: 'search.errors.tooManyConditions' } });
  });

  it('puts the error of one line at the whole list of what to write out', () => {
    const brief = { ...emptyForm('ru').brief, looking: 'x'.repeat(501), extract: `цена\n${'x'.repeat(81)}` };
    expect(refused({ ...withMusts('Категория B'), text: 'Нужны водители', title: 'Водители', brief }).fields).toEqual({
      'brief.looking': 'search.errors.tooLong',
      'brief.extract': 'search.errors.tooLong',
    });
  });

  it('is empty without a refusal', () => {
    expect(formErrors(undefined, [])).toEqual({ rows: {}, fields: {} });
  });
});

describe('priceRange', () => {
  it('says from what to what', () => {
    expect(priceRange({ minMicroUsd: 600_000, maxMicroUsd: 2_100_000 }, 'en')).toEqual({ from: '$0.60', to: '$2.10' });
  });

  it('names no lower end that rounds to nothing', () => {
    expect(priceRange({ minMicroUsd: 2000, maxMicroUsd: 7000 }, 'en')).toEqual({ from: null, to: '$0.01' });
  });
});

describe('parseRequestId', () => {
  it('takes a number written plainly', () => {
    expect(parseRequestId('17')).toBe(17);
  });

  it('takes nothing else', () => {
    for (const raw of ['', '0', '-1', '1.5', '1e3', ' 1', '01', '0x1', 'new', '9'.repeat(20)]) {
      expect(parseRequestId(raw)).toBeNull();
    }
  });
});
