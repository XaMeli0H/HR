import { and, asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseDb, Db } from '@/db';
import { employers, searchConditions, searchRequests, users, vacancies } from '@/db/schema';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import { REQUEST_TITLE_MAX } from './const';
import type { RequestInput } from './requestSchema';
import {
  activeRequests,
  createRequest,
  fromVacancy,
  getRequest,
  listRequests,
  setRequestState,
  updateRequest,
  type RequestWithConditions,
} from './requests';

const NOW = 1_000_000;
const LATER = 2_000_000;

let base: BaseDb;
let a: Db;
let b: Db;

type ConditionInput = RequestInput['conditions'][number];

function condition(kind: ConditionInput['kind'], text: string, more: Partial<ConditionInput> = {}): ConditionInput {
  return { kind, text, origin: 'user', state: 'active', ...more };
}

function input(more: Partial<RequestInput> = {}): RequestInput {
  return {
    kind: 'candidate',
    title: 'Водители',
    text: 'Нужны водители',
    brief: { looking: 'водителей', author: 'сам водитель', geography: 'Германия', languages: 'ru', extract: ['телефон'] },
    language: 'ru',
    vacancyId: null,
    conditions: [condition('must', 'категория B'), condition('plus', 'немецкий', { origin: 'ai' }), condition('minus', 'курит', { state: 'off' })],
    ...more,
  };
}

async function addVacancy(db: Db, more: Partial<typeof vacancies.$inferInsert> = {}): Promise<number> {
  const [employer] = await db.insert(employers).values({ roomId: db.roomId, name: 'Secret Employer' }).returning();
  const [row] = await db
    .insert(vacancies)
    .values({ title: 'Водитель', ...more, roomId: db.roomId, employerId: employer.id })
    .returning();
  return row.id;
}

/** The conditions of a saved request as the input of the next save. */
function kept(request: RequestWithConditions): ConditionInput[] {
  return request.conditions.map(({ id, kind, text, origin, state }) => ({ id, kind, text, origin, state }));
}

const stored = async (db: Db) => ({
  requests: await db.select().from(searchRequests).where(eq(searchRequests.roomId, db.roomId)),
  conditions: await db
    .select()
    .from(searchConditions)
    .where(eq(searchConditions.roomId, db.roomId))
    .orderBy(asc(searchConditions.id)),
});

beforeEach(async () => {
  base = await createBaseTestDb();
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
});

describe('createRequest', () => {
  it('writes the request and its conditions', async () => {
    const [user] = await base.insert(users).values({ login: 'u', name: 'U', passwordHash: 'x' }).returning();
    const made = await createRequest(a, input({ conditions: [condition('must', 'категория B', { id: 999 }), condition('minus', 'курит', { origin: 'ai', state: 'off' })] }), user.id, NOW);

    const row = {
      id: made.id,
      roomId: a.roomId,
      kind: 'candidate',
      title: 'Водители',
      text: 'Нужны водители',
      brief: input().brief,
      language: 'ru',
      vacancyId: null,
      state: 'active',
      version: 1,
      createdByUserId: user.id,
      createdAt: NOW,
      updatedAt: NOW,
    };
    const conditions = [
      { roomId: a.roomId, requestId: made.id, kind: 'must', text: 'категория B', origin: 'user', state: 'active', position: 0, createdAt: NOW },
      { roomId: a.roomId, requestId: made.id, kind: 'minus', text: 'курит', origin: 'ai', state: 'off', position: 1, createdAt: NOW },
    ];
    expect(made).toMatchObject({ ...row, conditions });
    expect(made.conditions[0].id).not.toBe(999);
    expect(await stored(a)).toEqual({ requests: [row], conditions: made.conditions });
  });

  it('takes the title for an empty «looking»', async () => {
    const made = await createRequest(a, input({ brief: { ...input().brief, looking: '' } }), null, NOW);
    expect(made.brief.looking).toBe('Водители');
  });

  it('ties the room’s own vacancy, whatever its status', async () => {
    const vacancyId = await addVacancy(a, { status: 'closed' });
    expect((await createRequest(a, input({ vacancyId }), null, NOW)).vacancyId).toBe(vacancyId);
  });

  it('refuses a vacancy of another room and writes nothing', async () => {
    const vacancyId = await addVacancy(b);
    await expect(createRequest(a, input({ vacancyId }), null, NOW)).rejects.toMatchObject({
      key: 'search.errors.vacancyNotFound',
      field: 'vacancyId',
    });
    expect(await stored(a)).toEqual({ requests: [], conditions: [] });
  });

  it('writes no vacancy for a request that is not about candidates', async () => {
    const vacancyId = await addVacancy(b);
    expect((await createRequest(a, input({ kind: 'other', vacancyId }), null, NOW)).vacancyId).toBeNull();
  });

  it('needs an active must and writes nothing without it', async () => {
    const conditions = [condition('must', 'x', { state: 'off' }), condition('plus', 'y')];
    await expect(createRequest(a, input({ conditions }), null, NOW)).rejects.toMatchObject({
      key: 'search.errors.mustRequired',
      field: 'conditions',
    });
    expect(await stored(a)).toEqual({ requests: [], conditions: [] });
  });
});

describe('updateRequest', () => {
  it('changes, adds and removes conditions, keeping ids and origins', async () => {
    const made = await createRequest(a, input(), null, NOW);
    const [must, plus] = made.conditions;
    const saved = await updateRequest(
      a,
      made.id,
      input({
        title: 'Новое',
        conditions: [
          condition('exclude', 'посредник'),
          condition('minus', 'немецкий A1', { id: plus.id, state: 'off' }),
          condition('must', 'категория C', { id: must.id, origin: 'ai' }),
        ],
      }),
      made.updatedAt,
      LATER,
    );

    expect(saved).toMatchObject({ title: 'Новое', createdAt: NOW, updatedAt: LATER, state: 'active', version: 2 });
    expect(saved.conditions).toMatchObject([
      { kind: 'exclude', text: 'посредник', origin: 'user', position: 0, createdAt: LATER },
      { id: plus.id, kind: 'minus', text: 'немецкий A1', origin: 'ai', state: 'off', position: 1, createdAt: NOW },
      { id: must.id, kind: 'must', text: 'категория C', origin: 'user', state: 'active', position: 2, createdAt: NOW },
    ]);
    expect((await stored(a)).conditions.map((c) => c.id).sort()).toEqual(saved.conditions.map((c) => c.id).sort());
    expect(await getRequest(a, made.id)).toEqual(saved);
  });

  type Change = (made: RequestWithConditions) => Partial<RequestInput>;
  const editAt = (index: number, patch: Partial<ConditionInput>): Change => (made) => ({
    conditions: kept(made).map((c, i) => (i === index ? { ...c, ...patch } : c)),
  });

  it.each<[string, Change]>([
    ['the brief', () => ({ brief: { ...input().brief, geography: 'Австрия' } })],
    ['the things to pull out', () => ({ brief: { ...input().brief, extract: [] } })],
    ['a new active condition', (made) => ({ conditions: [...kept(made), condition('plus', 'опыт')] })],
    ['the text of an active condition', editAt(1, { text: 'английский' })],
    ['the kind of an active condition', editAt(1, { kind: 'minus' })],
    ['an active condition switched off', editAt(1, { state: 'off' })],
    ['an off condition switched on', editAt(2, { state: 'active' })],
    ['an active condition removed', (made) => ({ conditions: kept(made).filter((_, i) => i !== 1) })],
  ])('raises the version on %s', async (_, change) => {
    const made = await createRequest(a, input(), null, NOW);
    const saved = await updateRequest(a, made.id, input({ conditions: kept(made), ...change(made) }), made.updatedAt, LATER);
    expect(saved.version).toBe(2);
  });

  it.each<[string, Change]>([
    ['nothing', () => ({})],
    ['the title', () => ({ title: 'Другое' })],
    ['the text', () => ({ text: 'Иначе' })],
    ['the kind of the request', () => ({ kind: 'other' })],
    ['the language', () => ({ language: 'ro' })],
    ['the order', (made) => ({ conditions: kept(made).reverse() })],
    ['an off condition', editAt(2, { text: 'пьёт', kind: 'exclude' })],
    ['an off condition removed', (made) => ({ conditions: kept(made).slice(0, 2) })],
    [
      'the same condition written anew',
      (made) => ({ conditions: kept(made).map((c, i) => (i === 1 ? condition(c.kind, c.text) : c)) }),
    ],
  ])('keeps the version on a change of %s', async (_, change) => {
    const made = await createRequest(a, input(), null, NOW);
    const saved = await updateRequest(a, made.id, input({ conditions: kept(made), ...change(made) }), made.updatedAt, LATER);
    expect(saved.version).toBe(1);
  });

  // With no author written the model is told the usual one, and that one depends on the kind.
  it('raises the version on the kind when the author is empty', async () => {
    const brief = { ...input().brief, author: '' };
    const made = await createRequest(a, input({ brief }), null, NOW);
    const next = input({ kind: 'other', brief, conditions: kept(made) });
    const saved = await updateRequest(a, made.id, next, made.updatedAt, LATER);
    expect(saved.version).toBe(2);
  });

  it('raises the version on an author written where there was none', async () => {
    const made = await createRequest(a, input({ brief: { ...input().brief, author: '' } }), null, NOW);
    const saved = await updateRequest(a, made.id, input({ conditions: kept(made) }), made.updatedAt, LATER);
    expect(saved.version).toBe(2);
  });

  it('keeps the version on a change of the vacancy', async () => {
    const vacancyId = await addVacancy(a);
    const made = await createRequest(a, input(), null, NOW);
    const saved = await updateRequest(a, made.id, input({ vacancyId, conditions: kept(made) }), made.updatedAt, LATER);
    expect(saved).toMatchObject({ vacancyId, version: 1 });
  });

  it('compares the brief after the empty «looking» is filled', async () => {
    const empty = { ...input().brief, looking: '' };
    const made = await createRequest(a, input({ brief: empty }), null, NOW);
    const saved = await updateRequest(a, made.id, input({ brief: empty, conditions: kept(made) }), made.updatedAt, LATER);
    expect(saved).toMatchObject({ version: 1, brief: { looking: 'Водители' } });
  });

  it('keeps the author and a pause', async () => {
    const [user] = await base.insert(users).values({ login: 'u', name: 'U', passwordHash: 'x' }).returning();
    const made = await createRequest(a, input(), user.id, NOW);
    await setRequestState(a, made.id, 'paused');
    const saved = await updateRequest(a, made.id, input({ conditions: kept(made) }), made.updatedAt, LATER);
    expect(saved).toMatchObject({ state: 'paused', createdByUserId: user.id });
  });

  async function expectRefused(db: Db, id: number, next: RequestInput, key: string, expected = NOW) {
    const before = await stored(a);
    await expect(updateRequest(db, id, next, expected, LATER)).rejects.toMatchObject({ key });
    expect(await stored(a)).toEqual(before);
  }

  it('does not find a request of another room', async () => {
    const made = await createRequest(a, input(), null, NOW);
    await expectRefused(b, made.id, input(), 'search.errors.notFound');
  });

  it('refuses an archived request', async () => {
    const made = await createRequest(a, input(), null, NOW);
    await setRequestState(a, made.id, 'archived');
    await expectRefused(a, made.id, input(), 'search.errors.archived');
  });

  it('refuses a condition of another request and one listed twice', async () => {
    const made = await createRequest(a, input(), null, NOW);
    const other = await createRequest(a, input(), null, NOW);
    const foreign = [...kept(made), condition('plus', 'чужое', { id: other.conditions[0].id })];
    await expectRefused(a, made.id, input({ title: 'Новое', conditions: foreign }), 'search.errors.notFound');
    const twice = [...kept(made), kept(made)[0]];
    await expectRefused(a, made.id, input({ title: 'Новое', conditions: twice }), 'search.errors.notFound');
  });

  it('rolls back what it had written before a condition it does not know', async () => {
    const made = await createRequest(a, input(), null, NOW);
    const [must, ...rest] = kept(made);
    const conditions = [
      condition('plus', 'новое'),
      { ...must, text: 'категория C' },
      ...rest,
      condition('plus', 'чужое', { id: 999_999 }),
    ];
    await expectRefused(a, made.id, input({ title: 'Новое', conditions }), 'search.errors.notFound');
  });

  it('refuses a save made over somebody else’s, even with the same version', async () => {
    const made = await createRequest(a, input(), null, NOW);
    const first = await updateRequest(a, made.id, input({ title: 'Первый', conditions: kept(made) }), made.updatedAt, LATER);
    expect(first.version).toBe(made.version);
    await expectRefused(a, made.id, input({ title: 'Второй', conditions: kept(made) }), 'search.errors.changed', made.updatedAt);
  });

  it('tells apart two saves of the same millisecond', async () => {
    const made = await createRequest(a, input(), null, NOW);
    const first = await updateRequest(a, made.id, input({ conditions: kept(made) }), NOW, NOW);
    expect(first.updatedAt).toBe(NOW + 1);
    const second = await updateRequest(a, made.id, input({ conditions: kept(first) }), first.updatedAt, NOW);
    expect(second.updatedAt).toBe(NOW + 2);
  });

  it('refuses a foreign vacancy and a set without an active must', async () => {
    const made = await createRequest(a, input(), null, NOW);
    const vacancyId = await addVacancy(b);
    await expectRefused(a, made.id, input({ vacancyId, conditions: kept(made) }), 'search.errors.vacancyNotFound');
    await expectRefused(a, made.id, input({ conditions: kept(made).slice(1) }), 'search.errors.mustRequired');
  });
});

describe('setRequestState', () => {
  const row = async (id: number) => {
    const [found] = await a
      .select()
      .from(searchRequests)
      .where(and(eq(searchRequests.id, id), eq(searchRequests.roomId, a.roomId)));
    return found;
  };

  it('pauses, archives and brings back, without a new version or a new updatedAt', async () => {
    const made = await createRequest(a, input(), null, NOW);
    for (const state of ['paused', 'archived', 'active'] as const) {
      await setRequestState(a, made.id, state);
      expect(await row(made.id)).toMatchObject({ state, updatedAt: NOW, version: 1 });
    }
  });

  it('does not spoil a save that was opened before a pause', async () => {
    const made = await createRequest(a, input(), null, NOW);
    await setRequestState(a, made.id, 'paused');
    const saved = await updateRequest(a, made.id, input({ conditions: kept(made) }), made.updatedAt, LATER);
    expect(saved.state).toBe('paused');
  });

  it('does not bring back a request without an active must', async () => {
    const [bare] = await a
      .insert(searchRequests)
      .values({ roomId: a.roomId, kind: 'other', title: 't', text: 't', brief: input().brief, state: 'paused', updatedAt: NOW })
      .returning();
    await a.insert(searchConditions).values({ roomId: a.roomId, requestId: bare.id, kind: 'must', text: 'x', state: 'off' });
    await expect(setRequestState(a, bare.id, 'active')).rejects.toMatchObject({
      key: 'search.errors.mustRequired',
      field: 'conditions',
    });
    expect(await row(bare.id)).toMatchObject({ state: 'paused', updatedAt: NOW });
  });

  it('does not find a request of another room', async () => {
    const made = await createRequest(a, input(), null, NOW);
    await expect(setRequestState(b, made.id, 'paused')).rejects.toMatchObject({ key: 'search.errors.notFound' });
    expect((await row(made.id)).state).toBe('active');
  });
});

describe('reading', () => {
  it('lists active, then paused, then archived, the newer first', async () => {
    const ids: number[] = [];
    // createdAt does not follow the ids, so that the two sort keys can be told apart.
    for (const at of [3, 1, 2, 2, 4]) ids.push((await createRequest(a, input(), null, at)).id);
    await createRequest(b, input(), null, NOW);
    await setRequestState(a, ids[4], 'archived');
    await setRequestState(a, ids[3], 'paused');
    expect((await listRequests(a)).map((r) => r.id)).toEqual([ids[0], ids[2], ids[1], ids[3], ids[4]]);
  });

  it('gets all conditions in their order, and nothing of another room', async () => {
    const made = await createRequest(a, input(), null, NOW);
    const saved = await updateRequest(a, made.id, input({ conditions: kept(made).reverse() }), made.updatedAt, LATER);
    expect((await getRequest(a, made.id))?.conditions.map((c) => c.text)).toEqual(['курит', 'немецкий', 'категория B']);
    expect(saved.conditions.map((c) => c.position)).toEqual([0, 1, 2]);
    expect(await getRequest(b, made.id)).toBeNull();
    expect(await getRequest(a, made.id + 100)).toBeNull();
  });

  it('reads a request and its conditions in one statement', async () => {
    const made = await createRequest(a, input(), null, NOW);
    const select = vi.spyOn(a, 'select');
    expect(await getRequest(a, made.id)).toEqual(made);
    expect(select).toHaveBeenCalledTimes(1);
    select.mockClear();
    expect(await activeRequests(a)).toEqual([{ ...made, conditions: made.conditions.slice(0, 2) }]);
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('keeps a request that has no live condition', async () => {
    const made = await createRequest(a, input(), null, NOW);
    await a.delete(searchConditions).where(eq(searchConditions.roomId, a.roomId));
    expect(await getRequest(a, made.id)).toMatchObject({ id: made.id, conditions: [] });
    expect(await activeRequests(a)).toMatchObject([{ id: made.id, conditions: [] }]);
  });

  it('gives the sorting only live requests with live conditions', async () => {
    expect(await activeRequests(a)).toEqual([]);
    const one = await createRequest(a, input(), null, NOW);
    const paused = await createRequest(a, input(), null, NOW);
    const two = await createRequest(a, input(), null, 1);
    const foreign = await createRequest(b, input(), null, NOW);
    await setRequestState(a, paused.id, 'paused');

    const found = await activeRequests(a);
    expect(found.map((r) => r.id)).toEqual([one.id, two.id]);
    expect(found[0].conditions).toEqual(one.conditions.slice(0, 2));
    expect(found[1].conditions).toEqual(two.conditions.slice(0, 2));
    expect((await activeRequests(b)).map((r) => r.id)).toEqual([foreign.id]);
  });
});

describe('fromVacancy', () => {
  it('gives the filled fields in their order, without the employer', async () => {
    const id = await addVacancy(a, {
      title: 'Водитель CE',
      schedule: ' 5/2 ',
      conditions: 'жильё',
      duties: '   ',
      requirements: 'категория CE\n',
      location: 'Берлин',
      notes: 'внутреннее',
      contactName: 'Иван',
    });
    expect(await fromVacancy(a, id)).toEqual({
      vacancyId: id,
      title: 'Водитель CE',
      parts: [
        { field: 'title', value: 'Водитель CE' },
        { field: 'location', value: 'Берлин' },
        { field: 'requirements', value: 'категория CE' },
        { field: 'conditions', value: 'жильё' },
        { field: 'schedule', value: '5/2' },
      ],
    });
  });

  it('cuts a long title to what a request takes, never through a character', async () => {
    const plain = await addVacancy(a, { title: 'x'.repeat(200) });
    expect((await fromVacancy(a, plain)).title).toBe('x'.repeat(REQUEST_TITLE_MAX));
    // The emoji takes two UTF-16 units, the measure of the form: it does not fit and goes whole.
    const paired = await addVacancy(a, { title: `${'x'.repeat(REQUEST_TITLE_MAX - 1)}🚚 CE` });
    expect((await fromVacancy(a, paired)).title).toBe('x'.repeat(REQUEST_TITLE_MAX - 1));
  });

  it('cuts a long title between words', async () => {
    const id = await addVacancy(a, { title: 'водитель '.repeat(20) });
    expect((await fromVacancy(a, id)).title).toBe('водитель '.repeat(13).trimEnd());
  });

  it('does not find a vacancy of another room', async () => {
    const id = await addVacancy(b);
    await expect(fromVacancy(a, id)).rejects.toMatchObject({ key: 'search.errors.vacancyNotFound', field: 'vacancyId' });
  });
});
