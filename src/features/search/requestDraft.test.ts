import { describe, expect, it } from 'vitest';
import { parseInput } from '@/lib/action';
import { REQUEST_TEXT_MAX } from './const';
import type { RequestDraft } from './draft';
import {
  afterSave,
  holdsOnly,
  opened,
  readUnsaved,
  resume,
  unsavedKey,
  unsavedValue,
  withDraft,
  type Unsaved,
} from './requestDraft';
import {
  addCondition,
  changeConditionText,
  leftBehind,
  moveCondition,
  removeCondition,
  requestInput,
  startByHand,
  toggleCondition,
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
  brief: { looking: 'Водители', author: 'тот, кто ищет работу', geography: 'Германия', languages: '', extract: ['опыт', 'телефон'] },
  language: 'ru',
  vacancyId: 7,
  state: 'active',
  version: 1,
  createdByUserId: 1,
  createdAt: 1,
  updatedAt: 100,
  conditions: [
    stored(11, 'must', 'Ищет работу водителем'),
    stored(12, 'must', 'Есть категория B', { origin: 'user' }),
    stored(13, 'exclude', 'Объявление от агентства', { state: 'off' }),
  ],
};

const draft: RequestDraft = {
  title: 'Диван в Берлине',
  brief: { looking: 'диван', author: 'тот, кто отдаёт', geography: 'Берлин', languages: '', extract: ['район'] },
  conditions: [
    { kind: 'must', text: 'Предлагают диван', origin: 'ai' },
    { kind: 'exclude', text: 'Диван продают', origin: 'ai' },
  ],
};

/** The vacancies the page offers. */
const offered = [7, 8];
const original = opened(request, 'ru');
const blank = opened(undefined, 'ru');
const [ai, own, off] = original.form.conditions;

const edited = (from: Unsaved, form: Partial<RequestFormState>): Unsaved => ({ ...from, form: { ...from.form, ...form } });

/** The request as the server has it once this form is saved: conditions sent without an id get new ones. */
function savedAs(form: RequestFormState, updatedAt: number): RequestWithConditions {
  const sent = parseInput(requestSchema, requestInput(form));
  if (!sent.ok) throw new Error(sent.error);
  const { conditions, brief, ...rest } = sent.data;
  return {
    ...request,
    ...rest,
    updatedAt,
    brief: { ...brief, looking: brief.looking || rest.title },
    conditions: conditions.map(({ id, kind, text, origin, state }, i) => stored(id ?? updatedAt + i, kind, text, { origin, state })),
  };
}

describe('unsavedKey', () => {
  it('keeps the rooms, the people, the requests and a new one apart', () => {
    const keys = [
      unsavedKey(1, 2, 3),
      unsavedKey(4, 2, 3),
      unsavedKey(1, 4, 3),
      unsavedKey(1, 2, 4),
      unsavedKey(1, 2, undefined),
      unsavedKey(2, 1, 3),
      unsavedKey(1, 3, 2),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    expect(unsavedKey(1, 2, 3)).toBe(keys[0]);
  });
});

describe('unsavedValue', () => {
  it('keeps nothing of a form nobody has changed', () => {
    expect(unsavedValue(original, original)).toBeNull();
    expect(unsavedValue(blank, blank)).toBeNull();
    // The second step opened by hand has an empty row in it and nothing written.
    expect(unsavedValue({ ...blank, form: startByHand(blank.form), checking: true }, blank)).toBeNull();
  });

  it('keeps whatever a person has changed, and it reads back the same', () => {
    const { form } = original;
    const { brief } = form;
    const changed: RequestFormState[] = [
      { ...form, kind: 'other' },
      { ...form, text: 'Нужны курьеры' },
      { ...form, title: 'Курьеры' },
      { ...form, brief: { ...brief, looking: 'курьеры' } },
      { ...form, brief: { ...brief, author: '' } },
      { ...form, brief: { ...brief, geography: 'Берлин' } },
      { ...form, brief: { ...brief, languages: 'русский' } },
      { ...form, brief: { ...brief, extract: 'опыт' } },
      { ...form, language: 'ro' },
      { ...form, vacancyId: null },
      changeConditionText(form, own.key, 'Есть категория C'),
      moveCondition(form, own.key, 'plus'),
      toggleCondition(form, off.key),
      removeCondition(form, ai.key),
      changeConditionText(form, own.key, `${own.text}\nГоворит по-немецки`),
    ];
    for (const next of changed) {
      const unsaved = { ...original, form: next };
      const kept = readUnsaved(unsavedValue(unsaved, original));
      expect(kept).not.toBeNull();
      expect(kept).toEqual(unsaved);
    }
  });

  it('forgets it once the form says the same again', () => {
    const { form } = original;
    const back: RequestFormState[] = [
      { ...form, title: ' Водители', text: 'Нужны  водители\n\n' },
      { ...form, brief: { ...form.brief, looking: 'Водители', extract: 'опыт\n\nтелефон\n' } },
      addCondition(form, 'plus'),
      changeConditionText(changeConditionText(form, ai.key, 'Ищет работу'), ai.key, ai.text),
      // Back in its group it is the last of the whole list, but on the screen all is as it was.
      moveCondition(moveCondition(form, own.key, 'plus'), own.key, 'must'),
      toggleCondition(toggleCondition(form, ai.key), ai.key),
    ];
    for (const next of back) expect(unsavedValue({ ...original, form: next }, original)).toBeNull();
  });

  it('takes a vacancy for no change where the request has none', () => {
    const things = opened({ ...request, kind: 'other', vacancyId: null }, 'ru');
    expect(unsavedValue(edited(things, { vacancyId: 7 }), things)).toBeNull();
  });
});

describe('readUnsaved', () => {
  const good = JSON.parse(JSON.stringify(original)) as Record<string, unknown>;
  const goodForm = good.form as Record<string, unknown>;

  it('takes what is spoilt or of another shape for nothing', () => {
    expect(readUnsaved(JSON.stringify(good))).toEqual(original);
    const broken = [
      null,
      '',
      'null',
      'not json',
      '{"form":',
      '[]',
      '{}',
      '"text"',
      JSON.stringify(goodForm),
      JSON.stringify({ ...good, base: undefined }),
      JSON.stringify({ ...good, updatedAt: 'вчера' }),
      JSON.stringify({ ...good, form: { ...goodForm, kind: 'house' } }),
      JSON.stringify({ ...good, form: { ...goodForm, brief: {} } }),
      JSON.stringify({ ...good, form: { ...goodForm, conditions: [{ text: 'Категория B' }] } }),
      JSON.stringify({ ...good, form: { ...goodForm, conditions: null } }),
    ];
    for (const raw of broken) expect(readUnsaved(raw)).toBeNull();
  });

  it('gives back a text that is too long for the server: it is to be made shorter, not lost', () => {
    const long = edited(original, { text: 'я'.repeat(REQUEST_TEXT_MAX + 1) });
    expect(readUnsaved(unsavedValue(long, original))).toEqual(long);
  });
});

describe('resume', () => {
  const change = edited(original, changeConditionText({ ...original.form, title: 'Курьеры' }, own.key, 'Есть категория C'));
  const raw = unsavedValue(change, original);

  it('has nothing to give back when nothing was kept', () => {
    expect(resume(null, request, 'ru', offered)).toBeNull();
    expect(resume('spoilt', request, 'ru', offered)).toBeNull();
    expect(resume(null, undefined, 'ru', offered)).toBeNull();
  });

  it('gives a request back the way it was left', () => {
    expect(resume(raw, request, 'ru', offered)).toEqual({ unsaved: change, outdated: false });
    // A pause is no edit: the server does not count it as one either.
    expect(resume(raw, { ...request, state: 'paused' }, 'ru', offered)).toEqual({ unsaved: change, outdated: false });
  });

  it('gives a new request back with its second step', () => {
    const typed = { ...edited(blank, { ...startByHand(blank.form), text: 'Нужны водители' }), checking: true };
    expect(resume(unsavedValue(typed, blank), undefined, 'ro', offered)).toEqual({ unsaved: typed, outdated: false });
  });

  it('gives back what had been left behind when the description changed', () => {
    const left = edited(original, { text: 'Нужны курьеры' });
    const back = resume(unsavedValue(left, original), request, 'ru', offered);
    expect(back && leftBehind(back.unsaved.form, back.unsaved.base)).toEqual({ conditions: true, details: false });
  });

  it('does not lay a draft over an archived request', () => {
    expect(resume(raw, { ...request, state: 'archived' }, 'ru', offered)).toBeNull();
  });

  it('lays the edits over a request somebody has changed meanwhile and says so', () => {
    // The AI's condition was reworded there: the server has it under a new id.
    const theirs = savedAs(changeConditionText({ ...original.form, title: 'Шофёры' }, ai.key, 'Ищет работу шофёром'), 200);
    const back = resume(raw, theirs, 'ru', offered);
    expect(back?.outdated).toBe(true);
    expect(back?.unsaved.form).toMatchObject({ title: 'Курьеры', text: 'Нужны водители' });
    expect(back?.unsaved.form.conditions.map(({ id, text }) => [id, text])).toEqual([
      [undefined, 'Ищет работу водителем'],
      [12, 'Есть категория C'],
      [13, 'Объявление от агентства'],
    ]);
    // Every id that is sent is one the server knows, or it would refuse the whole save.
    const known = theirs.conditions.map((condition) => condition.id);
    const sent = back ? requestInput(back.unsaved.form).conditions.flatMap(({ id }) => id ?? []) : [];
    expect(known).toEqual(expect.arrayContaining(sent));
  });

  it('goes on saying so after one more reload, until it is saved', () => {
    const theirs = savedAs({ ...original.form, title: 'Шофёры' }, 200);
    const back = resume(raw, theirs, 'ru', offered);
    if (!back) throw new Error('nothing was given back');
    expect(resume(unsavedValue(back.unsaved, opened(theirs, 'ru')), theirs, 'ru', offered)?.outdated).toBe(true);

    const saved = savedAs(back.unsaved.form, 300);
    const after = afterSave(back.unsaved, saved);
    expect(unsavedValue(after, opened(saved, 'ru'))).toBeNull();
    const again = edited(after, { title: 'Курьеры в Берлин' });
    expect(resume(unsavedValue(again, opened(saved, 'ru')), saved, 'ru', offered)).toEqual({ unsaved: again, outdated: false });
  });

  it('does not take the person’s own save for somebody else’s', () => {
    const saved = savedAs(change.form, 200);
    const again = edited(afterSave(change, saved), { text: 'Нужны курьеры' });
    const kept = unsavedValue(again, opened(saved, 'ru'));
    expect(resume(kept, saved, 'ru', offered)).toEqual({ unsaved: again, outdated: false });
    // The browser may show the page as it was before that save.
    expect(resume(kept, request, 'ru', offered)?.outdated).toBe(false);
  });

  it('has nothing to give back when it was saved and only the answer did not come', () => {
    expect(resume(raw, savedAs(change.form, 200), 'ru', offered)).toBeNull();
    const untitled = edited(original, { title: 'Курьеры', brief: { ...original.form.brief, looking: ' ' } });
    expect(resume(unsavedValue(untitled, original), savedAs(untitled.form, 200), 'ru', offered)).toBeNull();
  });
});

describe('resume and a vacancy that is gone', () => {
  const typed = edited(blank, { text: 'Нужны водители', vacancyId: 9 });

  it('leaves it out of a new request and keeps the rest', () => {
    const back = resume(unsavedValue(typed, blank), undefined, 'ru', offered);
    expect(back?.unsaved.form).toEqual({ ...typed.form, vacancyId: null });
  });

  it('puts back the vacancy the stored request has', () => {
    const changed = edited(original, { text: 'Нужны курьеры', vacancyId: 9 });
    const back = resume(unsavedValue(changed, original), request, 'ru', offered);
    expect(back?.unsaved.form).toEqual({ ...changed.form, vacancyId: 7 });
  });

  it('leaves none where the person chose none, though the stored request has one', () => {
    const changed = edited(original, { text: 'Нужны курьеры', vacancyId: null });
    const back = resume(unsavedValue(changed, original), request, 'ru', offered);
    expect(back?.unsaved.form.vacancyId).toBeNull();
  });

  it('leaves none when the stored request has none or its own is gone too', () => {
    for (const theirs of [{ ...request, vacancyId: null }, { ...request, vacancyId: 6 }]) {
      const from = opened(theirs, 'ru');
      const changed = edited(from, { text: 'Нужны курьеры', vacancyId: 9 });
      expect(resume(unsavedValue(changed, from), theirs, 'ru', offered)?.unsaved.form.vacancyId).toBeNull();
    }
  });

  it('has nothing to give back when the vacancy was the only change', () => {
    expect(resume(unsavedValue(edited(original, { vacancyId: 9 }), original), request, 'ru', offered)).toBeNull();
    expect(resume(unsavedValue(edited(blank, { vacancyId: 9 }), blank), undefined, 'ru', offered)).toBeNull();
  });

  it('keeps one that is still offered', () => {
    const changed = edited(original, { vacancyId: 8 });
    expect(resume(unsavedValue(changed, original), request, 'ru', offered)?.unsaved.form.vacancyId).toBe(8);
  });
});

describe('the language of a new request', () => {
  it('is no edit while nothing else is written', () => {
    // Kept while the program spoke Russian, opened in Romanian.
    const empty = { ...blank, form: startByHand(blank.form), checking: true };
    expect(resume(JSON.stringify(empty), undefined, 'ro', offered)).toBeNull();
    expect(unsavedValue(edited(blank, { language: 'en' }), blank)).toBeNull();
  });

  it('stays as it was once something is written', () => {
    const typed = edited(blank, { text: 'Нужны водители' });
    expect(resume(unsavedValue(typed, blank), undefined, 'ro', offered)?.unsaved.form.language).toBe('ru');
    const chosen = edited(typed, { language: 'en' });
    expect(resume(unsavedValue(chosen, blank), undefined, 'ro', offered)?.unsaved.form.language).toBe('en');
  });

  it('is an edit of a stored request', () => {
    expect(unsavedValue(edited(original, { language: 'ro' }), original)).not.toBeNull();
  });
});

describe('holdsOnly', () => {
  const sent = edited(original, { title: 'Курьеры' });

  it('is true when the tab keeps what was sent', () => {
    expect(holdsOnly(unsavedValue(sent, original), sent.form)).toBe(true);
  });

  it('is false when more has been written since, and the save of it is still to come', () => {
    const more = edited(sent, { title: 'Курьеры в Берлин' });
    const raw = unsavedValue(more, original);
    expect(holdsOnly(raw, sent.form)).toBe(false);
    // The answer to the first save has left it: after a reload the newer edit is there.
    const back = resume(raw, savedAs(sent.form, 200), 'ru', offered);
    expect(back).toMatchObject({ outdated: true, unsaved: { form: { title: 'Курьеры в Берлин' } } });
  });

  it('is false when nothing is kept', () => {
    expect(holdsOnly(null, sent.form)).toBe(false);
    expect(holdsOnly('spoilt', sent.form)).toBe(false);
  });
});

describe('afterSave', () => {
  it('takes what was saved for right: nothing is left behind until the next change', () => {
    const left = edited(original, { text: 'Нужны курьеры' });
    expect(leftBehind(left.form, left.base)).toEqual({ conditions: true, details: false });
    const after = afterSave(left, savedAs(left.form, 200));
    expect(leftBehind(after.form, after.base)).toEqual({ conditions: false, details: false });
    expect(leftBehind({ ...after.form, text: 'Нужны повара' }, after.base).conditions).toBe(true);
  });
});

describe('a draft of the AI', () => {
  it('is what the next changes are compared with', () => {
    const asked = edited(original, { text: 'Диван в Берлине бесплатно', kind: 'other' });
    const { form, base } = withDraft(asked, draft);
    expect(leftBehind({ ...form, text: 'Диван в Гамбурге' }, base)).toEqual({ conditions: true, details: false });
    expect(leftBehind({ ...form, title: 'Диван в Гамбурге' }, base)).toEqual({ conditions: false, details: true });
  });

  it('that came while the person was away is there when they are back, with nothing left behind', () => {
    const asked = edited(original, { text: 'Диван в Берлине бесплатно', kind: 'other' });
    const back = resume(unsavedValue(withDraft(asked, draft), original), request, 'ru', offered);
    expect(back).toMatchObject({
      outdated: false,
      unsaved: { checking: true, updatedAt: 100, form: { text: 'Диван в Берлине бесплатно', title: 'Диван в Берлине' } },
    });
    expect(back?.unsaved.form.conditions.map((row) => row.text)).toEqual(['Предлагают диван', 'Диван продают']);
    expect(back && leftBehind(back.unsaved.form, back.unsaved.base)).toEqual({ conditions: false, details: false });
  });

  it('opens the second step of a new request', () => {
    const asked = edited(blank, { text: 'Диван в Берлине бесплатно' });
    const back = resume(unsavedValue(withDraft(asked, draft), blank), undefined, 'ru', offered);
    expect(back?.unsaved).toMatchObject({ checking: true, updatedAt: null, form: { title: 'Диван в Берлине' } });
    // What is given back can be sent as it is.
    expect(back && parseInput(requestSchema, requestInput(back.unsaved.form)).ok).toBe(true);
  });
});
