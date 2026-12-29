import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { searchConditions, searchItems, searchMatches, searchRequests, searchSources, searchUsage } from '@/db/schema';
import { AppError } from '@/lib/action';
import { createTestDb } from '@/test/db';
import { createFakeAi, type FakeStep } from './ai/fake';
import type { AiFailure } from './ai/types';
import {
  BRIEF_FIELD_MAX,
  CONDITION_TEXT_MAX,
  CONDITIONS_MAX,
  DRAFT_MAX_TOKENS,
  EXTRACT_ITEM_MAX,
  EXTRACT_MAX,
  REQUEST_TEXT_MAX,
  REQUEST_TITLE_MAX,
} from './const';
import { DRAFT_RULES, draftRequest, type DraftInput } from './draft';
import { requestSchema } from './requestSchema';
import { setSearchSettings } from './settings';

const NOW = Date.UTC(2026, 11, 29, 12);

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await setSearchSettings(db, { enabled: true, monthlyLimitUsd: 100 });
});

const input = (over: Partial<DraftInput> = {}): DraftInput => ({
  kind: 'candidate',
  text: 'Водители категории B с правом на работу в ЕС',
  language: 'ru',
  ...over,
});

const answer = (over: Record<string, unknown> = {}) => ({
  title: 'Водители B, ЕС',
  looking: 'Человек ищет работу водителем',
  author: 'Ищущие работу',
  geography: 'ЕС',
  languages: 'русский',
  conditions: [
    { kind: 'must', text: 'Ищет работу водителем' },
    { kind: 'exclude', text: 'Объявление от агентства' },
  ],
  extract: ['опыт', 'документы'],
  ...over,
});

const draft = (data: unknown, over: Partial<DraftInput> = {}) =>
  draftRequest(db, createFakeAi([{ data }]), input(over), NOW);

const usageRows = () => db.select().from(searchUsage).where(eq(searchUsage.roomId, db.roomId));

/** The draft as the form would send it back. */
function asRequest(result: Awaited<ReturnType<typeof draftRequest>>, from: DraftInput) {
  return requestSchema.safeParse({ ...from, ...result, vacancyId: null });
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(AppError);
  return error instanceof AppError ? error.key : '';
}

describe('draftRequest', () => {
  it('asks the model once with the rules and the words of the employee', async () => {
    const ai = createFakeAi([{ data: answer() }]);
    await draftRequest(db, ai, input(), NOW);

    expect(ai.calls).toHaveLength(1);
    const [call] = ai.calls;
    expect(call.model).toBe('claude-opus-5-6');
    expect(call.effort).toBe('medium');
    expect(call.maxTokens).toBe(DRAFT_MAX_TOKENS);
    expect(call.system).toEqual([DRAFT_RULES]);
    expect(DRAFT_RULES.startsWith("You turn an employee's own words into a search request.")).toBe(true);
    expect(DRAFT_RULES.endsWith('must "The sofa is in Berlin".')).toBe(true);
    expect(DRAFT_RULES).toContain('The same goes for who posts the advert: "only from the owner"');
    expect(call.user).toBe(
      JSON.stringify({ kind: 'candidate', answerLanguage: 'Russian', today: 'Tuesday, 2026-12-29', text: input().text }),
    );
  });

  it.each([
    '"today", the day the text was written',
    'the language the text itself is written in is no ground',
    'A day counted from today, "this Saturday" or "next week", is written as a date, here and in "title" and "looking"',
    'Such a demand is an "exclude" when the adverts that fail it do say so, and a "plus" when they do not',
    'and for what has to be allowed: "we have a cat" becomes "Pets are not allowed".',
    'The place of the job is a demand on the worker as well, in any "candidate" text',
    'the town, when the text has one, is a "plus" of its own: "Is ready to work in Stuttgart"',
  ])('has in its rules: %s', (phrase) => {
    expect(DRAFT_RULES).toContain(phrase);
  });

  // 22:30 UTC in winter is already the next day in the zone of the program.
  it('names the day by the zone of the program, not by UTC', async () => {
    const ai = createFakeAi([{ data: answer() }]);
    await draftRequest(db, ai, input(), Date.UTC(2026, 11, 29, 22, 30));
    expect(JSON.parse(ai.calls[0].user)).toMatchObject({ today: 'Wednesday, 2026-12-30' });
  });

  it.each([
    ['ro', 'Romanian'],
    ['en', 'English'],
  ] as const)('asks for a draft in the language %s', async (language, name) => {
    const ai = createFakeAi([{ data: answer() }]);
    await draftRequest(db, ai, input({ kind: 'other', language }), NOW);
    expect(JSON.parse(ai.calls[0].user)).toMatchObject({ kind: 'other', answerLanguage: name });
  });

  it('returns the draft and saves nothing but the cost', async () => {
    await expect(draft(answer())).resolves.toEqual({
      title: 'Водители B, ЕС',
      brief: {
        looking: 'Человек ищет работу водителем',
        author: 'Ищущие работу',
        geography: 'ЕС',
        languages: 'русский',
        extract: ['опыт', 'документы'],
      },
      conditions: [
        { kind: 'must', text: 'Ищет работу водителем', origin: 'ai' },
        { kind: 'exclude', text: 'Объявление от агентства', origin: 'ai' },
      ],
    });

    const usage = await usageRows();
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ step: 'parse', requestId: null, state: 'done' });
    for (const table of [searchRequests, searchConditions, searchSources, searchItems, searchMatches]) {
      expect(await db.select().from(table).where(eq(table.roomId, db.roomId))).toEqual([]);
    }
  });

  it('trims every field', async () => {
    const result = await draft(
      answer({
        title: '  Title \n',
        looking: ' looking ',
        author: ' author ',
        geography: '  ',
        languages: ' languages ',
        conditions: [{ kind: 'must', text: '  A claim  ' }],
        extract: [' price '],
      }),
    );
    expect(result).toEqual({
      title: 'Title',
      brief: { looking: 'looking', author: 'author', geography: '', languages: 'languages', extract: ['price'] },
      conditions: [{ kind: 'must', text: 'A claim', origin: 'ai' }],
    });
  });

  it('cuts fields that are too long, between words', async () => {
    const long = 'слово '.repeat(1000);
    const from = input();
    const result = await draft(
      answer({
        title: long,
        looking: long,
        author: long,
        geography: long,
        languages: long,
        conditions: [{ kind: 'must', text: long }],
        extract: [long],
      }),
    );
    const cases: [string, number][] = [
      [result.title, REQUEST_TITLE_MAX],
      [result.brief.looking, BRIEF_FIELD_MAX],
      [result.brief.author, BRIEF_FIELD_MAX],
      [result.brief.geography, BRIEF_FIELD_MAX],
      [result.brief.languages, BRIEF_FIELD_MAX],
      [result.conditions[0].text, CONDITION_TEXT_MAX],
      [result.brief.extract[0], EXTRACT_ITEM_MAX],
    ];
    for (const [value, max] of cases) {
      expect(value.length).toBeLessThanOrEqual(max);
      expect(value.length).toBeGreaterThan(max - 7);
      expect(value.endsWith('слово')).toBe(true);
    }
    expect(asRequest(result, from).success).toBe(true);
  });

  it('keeps the first of repeated details, without empty ones, and no more than allowed', async () => {
    const result = await draft(
      answer({ extract: ['', '  ', 'Цена', 'цена', ...Array.from({ length: 20 }, (_, i) => `detail ${i}`)] }),
    );
    expect(result.brief.extract).toHaveLength(EXTRACT_MAX);
    expect(result.brief.extract.slice(0, 2)).toEqual(['Цена', 'detail 0']);
  });

  it('drops empty and repeated conditions and puts them in the order of the kinds', async () => {
    const result = await draft(
      answer({
        conditions: [
          { kind: 'plus', text: 'p1' },
          { kind: 'minus', text: 'm1' },
          { kind: 'plus', text: 'Есть ёлка' },
          { kind: 'must', text: 'есть  елка' },
          { kind: 'must', text: 'b2' },
          { kind: 'exclude', text: '   ' },
          { kind: 'exclude', text: 'e1' },
          { kind: 'must', text: 'a3' },
        ],
      }),
    );
    expect(result.conditions.map((c) => [c.kind, c.text])).toEqual([
      ['must', 'есть  елка'],
      ['must', 'b2'],
      ['must', 'a3'],
      ['exclude', 'e1'],
      ['plus', 'p1'],
      ['minus', 'm1'],
    ]);
  });

  it('keeps the stricter of two conditions worded the same', async () => {
    const result = await draft(
      answer({
        conditions: [
          { kind: 'plus', text: 'Есть права B' },
          { kind: 'must', text: 'Есть права B' },
        ],
      }),
    );
    expect(result.conditions).toEqual([{ kind: 'must', text: 'Есть права B', origin: 'ai' }]);
  });

  it('leaves out the conditions over the most, the required ones staying', async () => {
    const result = await draft(
      answer({
        conditions: [
          ...Array.from({ length: CONDITIONS_MAX + 5 }, (_, i) => ({ kind: 'plus', text: `plus ${i}` })),
          { kind: 'must', text: 'needed' },
        ],
      }),
    );
    expect(result.conditions).toHaveLength(CONDITIONS_MAX);
    expect(result.conditions[0]).toEqual({ kind: 'must', text: 'needed', origin: 'ai' });
  });

  it('fails when nothing is required', async () => {
    const data = answer({ conditions: [{ kind: 'plus', text: 'a' }, { kind: 'must', text: ' ' }] });
    await expect(refusal(draft(data))).resolves.toBe('search.errors.draftFailed');
  });

  it('names the request by what is sought when the title is empty', async () => {
    const result = await draft(answer({ title: ' ' }));
    expect(result.title).toBe('Человек ищет работу водителем');
  });

  it('says what is sought by the title when it is not said', async () => {
    const result = await draft(answer({ looking: ' ' }));
    expect(result.brief.looking).toBe('Водители B, ЕС');
  });

  it('takes the beginning of the text when there is neither title nor what is sought', async () => {
    const result = await draft(answer({ title: '', looking: '' }), { text: 'диван '.repeat(100).trim() });
    expect(result.title.length).toBeLessThanOrEqual(REQUEST_TITLE_MAX);
    expect(result.title.startsWith('диван диван')).toBe(true);
    expect(result.brief.looking).toBe(result.title);
  });

  it('fails when nothing is left to name the request by', async () => {
    // one character longer than a title may be: the cut leaves nothing of it
    const data = answer({ title: '', looking: '' });
    await expect(refusal(draft(data, { text: `a${'\u0301'.repeat(200)}` }))).resolves.toBe('search.errors.draftFailed');
  });

  it('cuts a long "looking" to the length of a title', async () => {
    const from = input();
    const result = await draft(answer({ title: '', looking: 'слово '.repeat(80).trim() }), from);
    expect(result.brief.looking.length).toBeGreaterThan(400);
    expect(result.title.length).toBeLessThanOrEqual(REQUEST_TITLE_MAX);
    expect(asRequest(result, from).success).toBe(true);
  });

  it('gives a draft the form accepts from the worst answer', async () => {
    const huge = '👨‍👩‍👧'.repeat(2000);
    const from = input({ text: 'x'.repeat(REQUEST_TEXT_MAX) });
    const result = await draft(
      {
        title: '',
        looking: '',
        author: huge,
        geography: huge,
        languages: huge,
        conditions: Array.from({ length: 100 }, (_, i) => ({ kind: 'must', text: `${i} ${huge}` })),
        extract: Array.from({ length: 100 }, (_, i) => `${i} ${huge}`),
      },
      from,
    );
    expect(asRequest(result, from).success).toBe(true);
  });

  const REASONS: [AiFailure, string][] = [
    ['auth', 'aiAccount'],
    ['spendLimit', 'aiAccount'],
    ['overloaded', 'aiBusy'],
    ['rateLimited', 'aiBusy'],
    ['refusal', 'draftFailed'],
    ['cutOff', 'draftFailed'],
    ['badOutput', 'draftFailed'],
    ['network', 'aiFailed'],
    ['failed', 'aiFailed'],
    ['refused', 'aiRefused'],
  ];

  it.each(REASONS)('says why the model gave nothing: %s, asking once', async (fail, key) => {
    const step: FakeStep = { fail };
    const ai = createFakeAi([step, { data: answer() }]);
    await expect(refusal(draftRequest(db, ai, input(), NOW))).resolves.toBe(`search.errors.${key}`);
    expect(ai.calls).toHaveLength(1);
  });

  it('says that there is no key', async () => {
    const ai = createFakeAi([], { configured: false });
    await expect(refusal(draftRequest(db, ai, input(), NOW))).resolves.toBe('search.errors.noKey');
    expect(ai.calls).toHaveLength(0);
  });

  it('says that the search is switched off', async () => {
    await setSearchSettings(db, { enabled: false, monthlyLimitUsd: 100 });
    const ai = createFakeAi([]);
    await expect(refusal(draftRequest(db, ai, input(), NOW))).resolves.toBe('search.errors.disabled');
    expect(ai.calls).toHaveLength(0);
  });

  it('says that the limit is spent', async () => {
    await db.insert(searchUsage).values({
      roomId: db.roomId,
      month: '2026-12',
      day: '2026-12-01',
      step: 'screen',
      model: 'claude-opus-5-6',
      state: 'done',
      costMicroUsd: 100_000_000,
      createdAt: NOW,
    });
    const ai = createFakeAi([]);
    await expect(refusal(draftRequest(db, ai, input(), NOW))).resolves.toBe('search.errors.limitReached');
    expect(ai.calls).toHaveLength(0);
  });
});
