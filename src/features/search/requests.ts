import { and, asc, desc, eq, inArray, type SQL } from 'drizzle-orm';
import type { Db } from '@/db';
import { SEARCH_REQUEST_STATES } from '@/db/enums';
import { searchConditions, searchRequests, vacancies } from '@/db/schema';
import { AppError } from '@/lib/action';
import { REQUEST_TITLE_MAX } from './const';
import type { RequestInput } from './requestSchema';
import type { SearchBrief, SearchCondition, SearchRequest, SearchRequestState } from './types';

/*
 * The requests of the search: what a room looks for and its conditions. `version` grows only
 * when what the model is told changes, so that matches reviewed earlier can be told apart.
 */

export type RequestWithConditions = SearchRequest & { conditions: SearchCondition[] };

export type VacancyPart = { field: 'title' | 'location' | 'requirements' | 'duties' | 'conditions' | 'schedule'; value: string };

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Reader = Pick<Db, 'select'>;
type ConditionWording = Pick<SearchCondition, 'kind' | 'text' | 'state'>;

const IMMEDIATE = { behavior: 'immediate' } as const;

function requireMust(conditions: ConditionWording[]): void {
  if (!conditions.some((c) => c.kind === 'must' && c.state === 'active')) {
    throw new AppError('search.errors.mustRequired', 'conditions');
  }
}

async function findRequest(tx: Reader, roomId: number, id: number): Promise<SearchRequest | null> {
  const [row] = await tx
    .select()
    .from(searchRequests)
    .where(and(eq(searchRequests.id, id), eq(searchRequests.roomId, roomId)));
  return row ?? null;
}

function conditionsOf(tx: Reader, roomId: number, requestId: number): Promise<SearchCondition[]> {
  return tx
    .select()
    .from(searchConditions)
    .where(and(eq(searchConditions.requestId, requestId), eq(searchConditions.roomId, roomId)))
    .orderBy(asc(searchConditions.position), asc(searchConditions.id));
}

/**
 * Requests with their conditions in one statement: read apart, a save landing in between
 * would pair the old brief and version with the new conditions.
 */
async function readRequests(db: Db, where: SQL | undefined, onlyActive = false): Promise<RequestWithConditions[]> {
  const rows = await db
    .select({ request: searchRequests, condition: searchConditions })
    .from(searchRequests)
    .leftJoin(
      searchConditions,
      and(
        eq(searchConditions.requestId, searchRequests.id),
        eq(searchConditions.roomId, db.roomId),
        onlyActive ? eq(searchConditions.state, 'active') : undefined,
      ),
    )
    .where(and(eq(searchRequests.roomId, db.roomId), where))
    .orderBy(asc(searchRequests.id), asc(searchConditions.position), asc(searchConditions.id));

  const found = new Map<number, RequestWithConditions>();
  for (const { request, condition } of rows) {
    const entry = found.get(request.id) ?? { ...request, conditions: [] };
    if (condition) entry.conditions.push(condition);
    found.set(request.id, entry);
  }
  return [...found.values()];
}

/** The columns a save writes from the input; checks the vacancy inside the same transaction. */
async function requestValues(tx: Reader, roomId: number, input: RequestInput) {
  const vacancyId = input.kind === 'candidate' ? input.vacancyId : null;
  if (vacancyId !== null) {
    const [vacancy] = await tx
      .select({ id: vacancies.id })
      .from(vacancies)
      .where(and(eq(vacancies.id, vacancyId), eq(vacancies.roomId, roomId)));
    if (!vacancy) throw new AppError('search.errors.vacancyNotFound', 'vacancyId');
  }
  const { looking, author, geography, languages, extract } = input.brief;
  // A brief that does not say what is sought is no use to the sorting.
  const brief: SearchBrief = { looking: looking.trim() ? looking : input.title, author, geography, languages, extract };
  return { kind: input.kind, title: input.title, text: input.text, brief, language: input.language, vacancyId };
}

async function insertCondition(
  tx: Tx,
  roomId: number,
  requestId: number,
  { kind, text, origin, state }: RequestInput['conditions'][number],
  position: number,
  now: number,
): Promise<void> {
  await tx.insert(searchConditions).values({ roomId, requestId, kind, text, origin, state, position, createdAt: now });
}

/** What the sorting goes by, in a form two saves can be compared in: the brief and the active conditions, unordered. */
function meaning(brief: SearchBrief, conditions: ConditionWording[]): string {
  const { looking, author, geography, languages, extract } = brief;
  const active = conditions
    .filter((c) => c.state === 'active')
    .map((c) => JSON.stringify([c.kind, c.text]))
    .sort();
  return JSON.stringify([looking, author, geography, languages, extract, active]);
}

export async function createRequest(
  db: Db,
  input: RequestInput,
  userId: number | null,
  now: number,
): Promise<RequestWithConditions> {
  const roomId = db.roomId;
  requireMust(input.conditions);
  return db.transaction(async (tx) => {
    const values = await requestValues(tx, roomId, input);
    const [request] = await tx
      .insert(searchRequests)
      .values({ ...values, roomId, state: 'active', version: 1, createdByUserId: userId, createdAt: now, updatedAt: now })
      .returning();
    for (const [position, condition] of input.conditions.entries()) {
      await insertCondition(tx, roomId, request.id, condition, position, now);
    }
    return { ...request, conditions: await conditionsOf(tx, roomId, request.id) };
  }, IMMEDIATE);
}

/**
 * `input.conditions` is the whole wanted set: listed ids are changed, new ones added, the rest
 * removed. `expectedUpdatedAt` is the `updatedAt` the edit started from: a save made meanwhile
 * by somebody else is not written over.
 */
export async function updateRequest(
  db: Db,
  id: number,
  input: RequestInput,
  expectedUpdatedAt: number,
  now: number,
): Promise<RequestWithConditions> {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const before = await findRequest(tx, roomId, id);
    if (!before) throw new AppError('search.errors.notFound');
    if (before.state === 'archived') throw new AppError('search.errors.archived');
    if (before.updatedAt !== expectedUpdatedAt) throw new AppError('search.errors.changed');
    requireMust(input.conditions);
    const values = await requestValues(tx, roomId, input);

    const old = await conditionsOf(tx, roomId, id);
    // Each id may be claimed once, and only by a condition of this request.
    const unclaimed = new Set(old.map((c) => c.id));
    for (const [position, condition] of input.conditions.entries()) {
      if (condition.id === undefined) {
        await insertCondition(tx, roomId, id, condition, position, now);
        continue;
      }
      if (!unclaimed.delete(condition.id)) throw new AppError('search.errors.notFound');
      const { kind, text, state } = condition;
      await tx
        .update(searchConditions)
        .set({ kind, text, state, position })
        .where(and(eq(searchConditions.id, condition.id), eq(searchConditions.roomId, roomId)));
    }
    if (unclaimed.size > 0) {
      await tx
        .delete(searchConditions)
        .where(and(inArray(searchConditions.id, [...unclaimed]), eq(searchConditions.roomId, roomId)));
    }

    const changed = meaning(before.brief, old) !== meaning(values.brief, input.conditions);
    const [request] = await tx
      .update(searchRequests)
      .set({
        ...values,
        version: before.version + (changed ? 1 : 0),
        // Always moves on, so that two saves of one millisecond are still told apart.
        updatedAt: Math.max(now, before.updatedAt + 1),
      })
      .where(and(eq(searchRequests.id, id), eq(searchRequests.roomId, roomId)))
      .returning();
    return { ...request, conditions: await conditionsOf(tx, roomId, id) };
  }, IMMEDIATE);
}

/** Leaves `updatedAt` alone: a pause must not make somebody's open edit look outdated. */
export async function setRequestState(db: Db, id: number, state: SearchRequestState): Promise<void> {
  const roomId = db.roomId;
  await db.transaction(async (tx) => {
    const request = await findRequest(tx, roomId, id);
    if (!request) throw new AppError('search.errors.notFound');
    if (request.state === state) return;
    if (state === 'active') requireMust(await conditionsOf(tx, roomId, id));
    await tx
      .update(searchRequests)
      .set({ state })
      .where(and(eq(searchRequests.id, id), eq(searchRequests.roomId, roomId)));
  }, IMMEDIATE);
}

export async function listRequests(db: Db): Promise<SearchRequest[]> {
  const rows = await db
    .select()
    .from(searchRequests)
    .where(eq(searchRequests.roomId, db.roomId))
    .orderBy(desc(searchRequests.createdAt), desc(searchRequests.id));
  // The sort is stable: within a state the newer stay first.
  return rows.sort((x, y) => SEARCH_REQUEST_STATES.indexOf(x.state) - SEARCH_REQUEST_STATES.indexOf(y.state));
}

export async function getRequest(db: Db, id: number): Promise<RequestWithConditions | null> {
  const [request] = await readRequests(db, eq(searchRequests.id, id));
  return request ?? null;
}

/** The live requests with their live conditions, as the sorting needs them. */
export function activeRequests(db: Db): Promise<RequestWithConditions[]> {
  return readRequests(db, eq(searchRequests.state, 'active'), true);
}

/** A vacancy may be named at greater length than a request. Cut between characters, counted as the form counts. */
function requestTitle(title: string): string {
  let cut = '';
  for (const char of title.trim()) {
    if (cut.length + char.length > REQUEST_TITLE_MAX) break;
    cut += char;
  }
  return cut.trimEnd();
}

/** The fields of a vacancy a new request can start from. Nothing about the employer goes out. */
export async function fromVacancy(
  db: Db,
  vacancyId: number,
): Promise<{ vacancyId: number; title: string; parts: VacancyPart[] }> {
  const [vacancy] = await db
    .select({
      title: vacancies.title,
      location: vacancies.location,
      requirements: vacancies.requirements,
      duties: vacancies.duties,
      conditions: vacancies.conditions,
      schedule: vacancies.schedule,
    })
    .from(vacancies)
    .where(and(eq(vacancies.id, vacancyId), eq(vacancies.roomId, db.roomId)));
  if (!vacancy) throw new AppError('search.errors.vacancyNotFound', 'vacancyId');

  const fields = ['title', 'location', 'requirements', 'duties', 'conditions', 'schedule'] as const;
  const parts = fields.flatMap((field): VacancyPart[] => {
    const value = vacancy[field]?.trim();
    return value ? [{ field, value }] : [];
  });
  return { vacancyId, title: requestTitle(vacancy.title), parts };
}
