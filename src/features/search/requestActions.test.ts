import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseDb, Db } from '@/db';
import { employers, searchItems, searchSources, vacancies } from '@/db/schema';
import { setOwner } from '@/features/settings/invites';
import { createUser } from '@/features/settings/service';
import type { ActionResult } from '@/lib/action';
import type { SessionUser } from '@/lib/auth';
import { ROOM_FIELD } from '@/lib/room-field';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import { createFakeAi, type FakeAi } from './ai/fake';
import { DAY_MS } from './const';
import { opened, resume, unsavedValue } from './requestDraft';
import { formFromRequest, requestInput } from './requestForm';
import { createRequest, getRequest, listRequests, type RequestWithConditions } from './requests';
import type { RequestInput } from './requestSchema';
import { setSearchSettings } from './settings';

// Only the session lookup, the page cache and the model are made up; the app database is an in-memory one.
const made = vi.hoisted(() => ({ user: null as SessionUser | null, ai: null as FakeAi | null }));
vi.mock(import('@/lib/auth'), async (importOriginal) => ({
  ...(await importOriginal()),
  getCurrentUser: async () => made.user,
}));
vi.mock(import('./ai'), async (importOriginal) => ({ ...(await importOriginal()), searchAi: () => made.ai! }));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath }));

const {
  createRequestAction,
  draftRequestAction,
  removeRequestAction,
  setRequestStateAction,
  startRecheckAction,
  updateRequestAction,
  vacancyTextAction,
} = await import('./requestActions');

const sofa: RequestInput = {
  kind: 'other',
  title: 'Free sofa',
  text: 'A free sofa in Berlin',
  brief: { looking: 'a sofa', author: 'who gives it away', geography: 'Berlin', languages: 'German', extract: ['size'] },
  language: 'en',
  vacancyId: null,
  conditions: [
    { kind: 'must', text: 'A sofa is offered', origin: 'user', state: 'active' },
    { kind: 'exclude', text: 'The sofa is sold', origin: 'user', state: 'active' },
  ],
};

const appDb = globalThis as { hrDb?: BaseDb };
let a: Db;
let b: Db;
let owner: SessionUser;
let worker: SessionUser;
let ai: FakeAi;
let request: RequestWithConditions;
let theirs: RequestWithConditions;
let vacancy: number;
let theirVacancy: number;

async function addVacancy(db: Db): Promise<number> {
  const roomId = db.roomId;
  const [employer] = await db.insert(employers).values({ roomId, name: 'Firm' }).returning({ id: employers.id });
  const [row] = await db
    .insert(vacancies)
    .values({ roomId, employerId: employer.id, title: 'Driver', location: 'Berlin' })
    .returning({ id: vacancies.id });
  return row.id;
}

/** An advert the request has not seen: it came in before. */
async function addItem(db: Db): Promise<void> {
  const roomId = db.roomId;
  const [source] = await db
    .insert(searchSources)
    .values({ roomId, kind: 'manual', externalId: 's', title: 'Group', createdAt: 0 })
    .returning({ id: searchSources.id });
  await db.insert(searchItems).values({
    roomId,
    sourceId: source.id,
    externalId: 'i',
    text: 'an advert',
    receivedAt: 0,
    textHash: 'h',
    screenState: 'done',
    expiresAt: Date.now() + DAY_MS,
  });
}

beforeEach(async () => {
  const base = await createBaseTestDb();
  appDb.hrDb = base;
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
  const boss = await createUser(a, { login: 'boss', name: 'Boss', password: 'password1' });
  await setOwner(a, boss.id, true);
  owner = { ...boss, isHost: false, roomId: a.roomId, roomName: 'A' };
  const user = await createUser(a, { login: 'worker', name: 'Worker', password: 'password1' });
  worker = { ...user, isHost: false, roomId: a.roomId, roomName: 'A' };
  await setSearchSettings(a, { enabled: true, monthlyLimitUsd: 10 });
  request = await createRequest(a, sofa, null, 1);
  theirs = await createRequest(b, sofa, null, 1);
  vacancy = await addVacancy(a);
  theirVacancy = await addVacancy(b);
  ai = createFakeAi([
    {
      data: {
        title: 'Sofa in Berlin',
        looking: 'a sofa',
        author: 'who gives it away',
        geography: 'Berlin',
        languages: '',
        conditions: [{ kind: 'must', text: 'A sofa is offered' }],
        extract: ['size'],
      },
    },
  ]);
  made.ai = ai;
  made.user = worker;
  revalidatePath.mockClear();
});

afterEach(() => {
  delete appDb.hrDb;
});

type Page = { [ROOM_FIELD]?: number };

type Send = (id: number, vacancyId: number, page: Page) => Promise<ActionResult<unknown>>;

/** The actions on a request that is there, each sent from the page of a room. */
const onRequest: [string, Send][] = [
  ['updateRequestAction', (id, _vacancyId, page) => updateRequestAction({ ...sofa, title: 'New', id, expectedUpdatedAt: 1, ...page })],
  ['setRequestStateAction', (id, _vacancyId, page) => setRequestStateAction({ id, state: 'paused', ...page })],
  ['removeRequestAction', (id, _vacancyId, page) => removeRequestAction({ id, ...page })],
  ['startRecheckAction', (id, _vacancyId, page) => startRecheckAction({ id, ...page })],
];
const actions: [string, Send][] = [
  ['draftRequestAction', (_id, _vacancyId, page) => draftRequestAction({ kind: 'other', text: 'A sofa', language: 'en', ...page })],
  ['vacancyTextAction', (_id, vacancyId, page) => vacancyTextAction({ vacancyId, ...page })],
  ['createRequestAction', (_id, _vacancyId, page) => createRequestAction({ ...sofa, ...page })],
  ...onRequest,
];

describe.each(actions)('%s', (_name, send) => {
  /** Nothing is written or shown anew, and the AI is not paid for an answer. */
  async function expectNothingDone() {
    expect(await listRequests(a)).toHaveLength(1);
    expect(await getRequest(a, request.id)).toEqual(request);
    expect(await getRequest(b, theirs.id)).toEqual(theirs);
    expect(ai.calls).toEqual([]);
    expect(revalidatePath).not.toHaveBeenCalled();
  }

  it('refuses when the room has no search', async () => {
    made.user = owner;
    await setSearchSettings(a, { enabled: false, monthlyLimitUsd: 10 });
    expect(await send(request.id, vacancy, {})).toEqual({ ok: false, error: 'search.errors.disabled' });
    await expectNothingDone();
  });

  it('refuses a page shown for another room', async () => {
    made.user = owner;
    expect(await send(request.id, vacancy, { [ROOM_FIELD]: b.roomId })).toEqual({
      ok: false,
      error: 'rooms.errors.switched',
    });
    await expectNothingDone();
  });
});

describe('what belongs to another room', () => {
  it.each(onRequest)('is not found by %s', async (_name, send) => {
    made.user = owner;
    expect(await send(theirs.id, theirVacancy, {})).toEqual({ ok: false, error: 'search.errors.notFound' });
    expect(await getRequest(b, theirs.id)).toEqual(theirs);
  });

  it('is not found among the vacancies either', async () => {
    const refusal = { ok: false, error: 'search.errors.vacancyNotFound' };
    expect(await vacancyTextAction({ vacancyId: theirVacancy })).toMatchObject(refusal);
    expect(await createRequestAction({ ...sofa, kind: 'candidate', vacancyId: theirVacancy })).toMatchObject(refusal);
  });
});

describe('draftRequestAction', () => {
  it('gives the draft and stores nothing', async () => {
    expect(await draftRequestAction({ kind: 'other', text: 'A free sofa', language: 'en' })).toEqual({
      ok: true,
      data: {
        title: 'Sofa in Berlin',
        brief: { looking: 'a sofa', author: 'who gives it away', geography: 'Berlin', languages: '', extract: ['size'] },
        conditions: [{ kind: 'must', text: 'A sofa is offered', origin: 'ai' }],
      },
    });
    expect(ai.calls).toHaveLength(1);
    expect(await listRequests(a)).toHaveLength(1);
  });

  it('does not ask the AI about an empty text', async () => {
    expect(await draftRequestAction({ kind: 'other', text: '  ', language: 'en' })).toEqual({
      ok: false,
      error: 'common.errors.invalid',
      fieldErrors: { text: 'search.errors.textRequired' },
    });
    expect(ai.calls).toEqual([]);
  });
});

describe('vacancyTextAction', () => {
  it('gives the fields of the vacancy, without its employer', async () => {
    expect(await vacancyTextAction({ vacancyId: vacancy })).toEqual({
      ok: true,
      data: {
        vacancyId: vacancy,
        title: 'Driver',
        parts: [
          { field: 'title', value: 'Driver' },
          { field: 'location', value: 'Berlin' },
        ],
      },
    });
  });
});

describe('createRequestAction', () => {
  it('stores the request of the employee and says which one it is', async () => {
    const result = await createRequestAction({ ...sofa, title: 'Another sofa', [ROOM_FIELD]: a.roomId });
    const [created] = (await listRequests(a)).filter((row) => row.id !== request.id);
    expect(result).toEqual({ ok: true, data: { id: created.id } });
    expect(created).toMatchObject({ title: 'Another sofa', state: 'active', createdByUserId: worker.id });
    expect(revalidatePath).toHaveBeenCalledWith('/search', 'layout');
  });

  it('names the fields that are wrong', async () => {
    const conditions = [{ kind: 'plus' as const, text: '' }];
    expect(await createRequestAction({ ...sofa, title: '', conditions })).toMatchObject({
      ok: false,
      fieldErrors: { title: 'search.errors.titleRequired', 'conditions.0.text': 'search.errors.conditionRequired' },
    });
  });
});

describe('updateRequestAction', () => {
  it('gives back what the form needs to save once more', async () => {
    const opened = requestInput(formFromRequest(request));
    const added = { ...opened, conditions: [...opened.conditions, { kind: 'plus' as const, text: 'It is nearly new' }] };
    const first = await updateRequestAction({ ...added, id: request.id, expectedUpdatedAt: request.updatedAt });
    if (!first.ok) throw new Error(first.error);
    expect(first.data).toEqual(await getRequest(a, request.id));
    expect(revalidatePath).toHaveBeenCalledWith('/search', 'layout');

    const second = await updateRequestAction({
      ...requestInput(formFromRequest(first.data)),
      title: 'Sofa for the office',
      id: request.id,
      expectedUpdatedAt: first.data.updatedAt,
    });
    if (!second.ok) throw new Error(second.error);
    expect(second.data.title).toBe('Sofa for the office');
    expect(second.data.conditions).toEqual(first.data.conditions);
  });

  it('does not write over a save made meanwhile', async () => {
    expect(await updateRequestAction({ ...sofa, title: 'New', id: request.id, expectedUpdatedAt: 0 })).toEqual({
      ok: false,
      error: 'search.errors.changed',
    });
    expect(await getRequest(a, request.id)).toEqual(request);
  });

  it('lets «what we are looking for» follow the title until it is written by hand', async () => {
    const stored = await createRequest(a, { ...sofa, brief: { ...sofa.brief, looking: '' } }, null, 1);
    expect(stored.brief.looking).toBe('Free sofa');
    const renamed = { ...formFromRequest(stored), title: 'Used piano' };
    expect(
      await updateRequestAction({ ...requestInput(renamed), id: stored.id, expectedUpdatedAt: stored.updatedAt }),
    ).toMatchObject({ ok: true, data: { title: 'Used piano', brief: { looking: 'Used piano' } } });
  });

  it('takes the edits a tab has kept while somebody else saved the request', async () => {
    const before = opened(request, 'en');
    const kept = unsavedValue({ ...before, form: { ...before.form, title: 'Red sofa' } }, before);
    // Their conditions come without the ids: the old ones are gone from the base.
    const other = await updateRequestAction({
      ...sofa,
      title: 'Blue sofa',
      id: request.id,
      expectedUpdatedAt: request.updatedAt,
    });
    if (!other.ok) throw new Error(other.error);

    const resumed = resume(kept, other.data, 'en', []);
    if (!resumed) throw new Error('nothing is given back');
    expect(resumed.outdated).toBe(true);
    expect(
      await updateRequestAction({
        ...requestInput(resumed.unsaved.form),
        id: request.id,
        expectedUpdatedAt: other.data.updatedAt,
      }),
    ).toMatchObject({ ok: true, data: { title: 'Red sofa', conditions: sofa.conditions } });
  });
});

describe('setRequestStateAction', () => {
  it.each(['paused', 'archived', 'active'] as const)('makes the request %s', async (state) => {
    expect(await setRequestStateAction({ id: request.id, state })).toMatchObject({ ok: true });
    expect(await getRequest(a, request.id)).toMatchObject({ state });
    expect(revalidatePath).toHaveBeenCalledWith('/search', 'layout');
  });
});

describe('removeRequestAction', () => {
  it('deletes the request for the owner and leaves its page', async () => {
    made.user = owner;
    await expect(removeRequestAction({ id: request.id })).rejects.toMatchObject({
      digest: expect.stringMatching(/^NEXT_REDIRECT;replace;\/search\/requests;/),
    });
    expect(await getRequest(a, request.id)).toBeNull();
    expect(revalidatePath).toHaveBeenCalledWith('/search', 'layout');
  });

  it('refuses an ordinary employee', async () => {
    expect(await removeRequestAction({ id: request.id })).toEqual({ ok: false, error: 'search.errors.ownerOnly' });
    expect(await getRequest(a, request.id)).toEqual(request);
  });
});

describe('startRecheckAction', () => {
  it('sends the collected adverts to be sorted and says how many', async () => {
    await addItem(a);
    expect(await startRecheckAction({ id: request.id })).toEqual({ ok: true, data: { count: 1 } });
    expect(revalidatePath).toHaveBeenCalledWith('/search', 'layout');
    expect(await startRecheckAction({ id: request.id })).toEqual({ ok: true, data: { count: 0 } });
  });
});
