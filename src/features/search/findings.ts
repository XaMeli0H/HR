import { and, asc, count, desc, eq, exists, gt, inArray, isNotNull, isNull, ne, not, notExists, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import type { Db } from '@/db';
import { searchItems, searchMatches, searchRequests, searchSources, users } from '@/db/schema';
import { AppError } from '@/lib/action';
import type { Paginated } from '@/lib/paginate';
import { FINDING_TTL_MS, RATING_REASON_MAX } from './const';
import { cutText, foldText } from './text';
import type {
  SearchAnswer,
  SearchContact,
  SearchFact,
  SearchMatchReason,
  SearchQueueState,
  SearchRating,
  SearchRequestKind,
  SearchRequestState,
  SearchSourceKind,
  SearchVerdict,
} from './types';

/*
 * What the screens of findings and of the rejected adverts read, and what a person decides
 * there. No model here.
 */

const IMMEDIATE = { behavior: 'immediate' } as const;
/** The most words of a query that are looked for. */
const QUERY_WORDS_MAX = 10;

export type FindingsShow = 'new' | 'good' | 'bad' | 'hidden';
export type FindingsNarrow = { requestId?: number; verdict?: 'fits' | 'maybe' };
/** The new ones are read by `listNewFindings`. */
export type FindingsFilter = FindingsNarrow & { show: Exclude<FindingsShow, 'new'> };

export type AdvertSource = { id: number; title: string; url: string | null; kind: SearchSourceKind };
export type Finding = {
  id: number;
  itemId: number;
  request: { id: number; title: string; kind: SearchRequestKind; state: SearchRequestState };
  reason: SearchMatchReason;
  state: SearchQueueState;
  /** null until reviewed: a person took it from the rejected ones */
  verdict: SearchVerdict | null;
  score: number | null;
  explanation: string | null;
  toClarify: string | null;
  answers: SearchAnswer[];
  facts: SearchFact[];
  contacts: SearchContact[];
  rating: SearchRating;
  ratingReason: string | null;
  ratedByName: string | null;
  ratedAt: number | null;
  hidden: boolean;
  /** reviewed under older conditions than the request has now */
  outdated: boolean;
  text: string;
  authorName: string | null;
  url: string | null;
  postedAt: number | null;
  receivedAt: number;
  source: AdvertSource;
  otherSources: number;
  similar: boolean;
};

export const FINDINGS_PAGE = 20;

export type NewFindings = {
  rows: Finding[];
  /** all that are not rated yet, wherever the page starts */
  total: number;
  /** the card to go on from; null when nothing follows */
  next: number | null;
  fromStart: boolean;
};

export type FindingCounts = { new: number; good: number; bad: number; hidden: number };

export type RejectedFilter = { requestId?: number; query?: string };
export type Rejected = {
  itemId: number;
  text: string;
  authorName: string | null;
  url: string | null;
  postedAt: number | null;
  receivedAt: number;
  source: AdvertSource;
  otherSources: number;
  similar: boolean;
  /** the quick screen gave up on it */
  failed: boolean;
  /** what the detailed review said, for the requests that got that far; empty: it never got to a detailed review */
  reviews: { matchId: number; requestId: number; requestTitle: string; state: SearchQueueState; explanation: string | null }[];
};
export const REJECTED_PAGE = 50;

export type RejectedList = {
  rows: Rejected[];
  /** all that the filter lets through, wherever the page starts */
  total: number;
  /** the advert to go on from; null when nothing follows */
  next: number | null;
  fromStart: boolean;
};

/**
 * What a finding is, for the lists, the counts and the rejected ones alike. Whatever a person has
 * rated is one, even if the review turned it down: it is kept and serves as an example until the
 * mark is withdrawn, so it has to be in sight. Never null in SQL, so that it can be negated. The
 * advert's own term plays no part: a finding outlives it.
 */
function isFinding(now: number): SQL {
  return and(
    or(
      and(eq(searchMatches.state, 'done'), isNotNull(searchMatches.verdict), inArray(searchMatches.verdict, ['fits', 'maybe'])),
      ne(searchMatches.rating, 'none'),
    ),
    or(isNull(searchMatches.expiresAt), gt(searchMatches.expiresAt, now)),
  )!;
}

/** The same advert is told apart by where else it came from, not by how many times. */
function otherSourcesOf(roomId: number): SQL<number> {
  const repeats = alias(searchItems, 'repeats');
  return sql<number>`(select count(distinct ${repeats.sourceId}) from ${searchItems} as ${sql.identifier('repeats')}
    where ${repeats.roomId} = ${roomId} and ${repeats.sameAsId} = ${searchItems.id}
    and ${ne(repeats.sourceId, searchItems.sourceId)})`;
}

const sourceColumns = {
  id: searchSources.id,
  title: searchSources.title,
  url: searchSources.url,
  kind: searchSources.kind,
};

/** The page asked for, held within the range; the same rules as `paginate`, for a list read page by page. */
function pageOf(total: number, page: number, pageSize: number) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const wanted = Number.isFinite(page) ? Math.floor(page) : 1;
  const current = Math.min(Math.max(1, wanted), pageCount);
  return { page: current, pageCount, offset: (current - 1) * pageSize };
}

const SHOWN: Record<FindingsShow, () => SQL | undefined> = {
  new: () => and(eq(searchMatches.rating, 'none'), eq(searchMatches.hidden, false)),
  good: () => and(eq(searchMatches.rating, 'good'), eq(searchMatches.hidden, false)),
  bad: () => and(eq(searchMatches.rating, 'bad'), eq(searchMatches.hidden, false)),
  hidden: () => eq(searchMatches.hidden, true),
};

function shownIn(db: Db, show: FindingsShow, { requestId, verdict }: FindingsNarrow, now: number): SQL | undefined {
  return and(
    eq(searchMatches.roomId, db.roomId),
    isFinding(now),
    SHOWN[show](),
    requestId === undefined ? undefined : eq(searchMatches.requestId, requestId),
    verdict === undefined ? undefined : eq(searchMatches.verdict, verdict),
  );
}

async function readFindings(db: Db, where: SQL | undefined, order: SQL[], limit: number, offset = 0): Promise<Finding[]> {
  const roomId = db.roomId;
  const found = await db
    .select({
      match: searchMatches,
      request: {
        id: searchRequests.id,
        title: searchRequests.title,
        kind: searchRequests.kind,
        state: searchRequests.state,
      },
      version: searchRequests.version,
      item: {
        text: searchItems.text,
        authorName: searchItems.authorName,
        url: searchItems.url,
        postedAt: searchItems.postedAt,
        receivedAt: searchItems.receivedAt,
        similar: searchItems.similar,
      },
      source: sourceColumns,
      otherSources: otherSourcesOf(roomId),
      ratedByName: users.name,
    })
    .from(searchMatches)
    .innerJoin(searchRequests, and(eq(searchRequests.id, searchMatches.requestId), eq(searchRequests.roomId, roomId)))
    .innerJoin(searchItems, and(eq(searchItems.id, searchMatches.itemId), eq(searchItems.roomId, roomId)))
    .innerJoin(searchSources, and(eq(searchSources.id, searchItems.sourceId), eq(searchSources.roomId, roomId)))
    .leftJoin(users, eq(users.id, searchMatches.ratedByUserId))
    .where(where)
    .orderBy(...order)
    .limit(limit)
    .offset(offset);

  return found.map(({ match, request, version, item, source, otherSources, ratedByName }): Finding => ({
    id: match.id,
    itemId: match.itemId,
    request,
    reason: match.reason,
    state: match.state,
    verdict: match.verdict,
    score: match.score,
    explanation: match.explanation,
    toClarify: match.toClarify,
    answers: match.answers ?? [],
    facts: match.facts ?? [],
    contacts: match.contacts ?? [],
    rating: match.rating,
    ratingReason: match.ratingReason,
    ratedByName,
    ratedAt: match.ratedAt,
    hidden: match.hidden,
    outdated: match.requestVersion !== null && match.requestVersion < version,
    ...item,
    text: item.text ?? '',
    source,
    otherSources,
  }));
}

/** A tab of what has been rated or hidden, the last decision first. */
export async function listFindings(db: Db, filter: FindingsFilter, page: number, now: number): Promise<Paginated<Finding>> {
  const where = shownIn(db, filter.show, filter, now);
  const [{ total }] = await db.select({ total: count() }).from(searchMatches).where(where);
  const { offset, ...position } = pageOf(total, page, FINDINGS_PAGE);
  const order = [sql`coalesce(${searchMatches.ratedAt}, ${searchMatches.reviewedAt}) desc`, desc(searchMatches.id)];
  return { rows: await readFindings(db, where, order, FINDINGS_PAGE, offset), total, ...position };
}

/** What the new ones are ordered by, the greatest first. Never null: a place in the list is compared by these. */
const PLACE = {
  fits: sql<number>`case when ${searchMatches.verdict} = 'fits' then 1 else 0 end`,
  score: sql<number>`coalesce(${searchMatches.score}, -1)`,
  reviewedAt: sql<number>`coalesce(${searchMatches.reviewedAt}, 0)`,
  id: searchMatches.id,
};

/**
 * The ones nobody has rated yet, the best first. A page starts below the card `after`: with a page
 * number it would skip as many findings as were rated, and so left the list, on the page before.
 * That card may itself be rated, hidden or no finding any more by now.
 */
export async function listNewFindings(
  db: Db,
  narrow: FindingsNarrow,
  after: number | null,
  now: number,
): Promise<NewFindings> {
  const where = shownIn(db, 'new', narrow, now);
  const [{ total }] = await db.select({ total: count() }).from(searchMatches).where(where);
  const [last] =
    after === null
      ? []
      : await db
          .select(PLACE)
          .from(searchMatches)
          .where(and(eq(searchMatches.id, after), eq(searchMatches.roomId, db.roomId)));
  const below =
    last &&
    sql`(${PLACE.fits}, ${PLACE.score}, ${PLACE.reviewedAt}, ${PLACE.id})
      < (${last.fits}, ${last.score}, ${last.reviewedAt}, ${last.id})`;
  const order = [desc(PLACE.fits), desc(PLACE.score), desc(PLACE.reviewedAt), desc(PLACE.id)];

  // One more than is shown tells whether the list goes on.
  const found = await readFindings(db, and(where, below), order, FINDINGS_PAGE + 1);
  const rows = found.slice(0, FINDINGS_PAGE);
  return { rows, total, next: found.length > rows.length ? rows[rows.length - 1].id : null, fromStart: !last };
}

/** By request. A request without findings is absent. */
export async function findingCounts(db: Db, now: number): Promise<Map<number, FindingCounts>> {
  const tally = (condition: SQL | undefined) => sql<number>`sum(case when ${condition} then 1 else 0 end)`.mapWith(Number);
  const rows = await db
    .select({
      requestId: searchMatches.requestId,
      new: tally(SHOWN.new()),
      good: tally(SHOWN.good()),
      bad: tally(SHOWN.bad()),
      hidden: tally(SHOWN.hidden()),
    })
    .from(searchMatches)
    .where(and(eq(searchMatches.roomId, db.roomId), isFinding(now)))
    .groupBy(searchMatches.requestId);
  return new Map(rows.map(({ requestId, ...counts }) => [requestId, counts]));
}

/**
 * Every word of the query has to be in the advert. The punctuation between the words is not looked
 * for; a dot within a word, as in «s.r.l», and signs like % are. A hyphen parts words as well:
 * folding turns every dash into one.
 */
function hasWords(query: string): SQL | undefined {
  const words = foldText(query)
    .split(/[\s",;!?()-]+/)
    .map((word) => word.replace(/^[.:'/]+|[.:'/]+$/g, ''))
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
    .slice(0, QUERY_WORDS_MAX);
  return and(
    ...words.map((word) => sql`${searchItems.folded} like ${`%${word.replace(/[\\%_]/g, '\\$&')}%`} escape '\\'`),
  );
}

/**
 * The last to come in first. A page starts below the advert `after`, for the same reason as in
 * `listNewFindings`: what a person takes leaves the list. That advert may itself be taken or have
 * run out by now.
 */
export async function listRejected(
  db: Db,
  filter: RejectedFilter,
  after: number | null,
  now: number,
): Promise<RejectedList> {
  const roomId = db.roomId;
  const { requestId } = filter;
  const pairs = (...conditions: (SQL | undefined)[]) =>
    db
      .select({ id: searchMatches.id })
      .from(searchMatches)
      .where(and(eq(searchMatches.roomId, roomId), eq(searchMatches.itemId, searchItems.id), ...conditions));
  const reviewed = inArray(searchMatches.state, ['done', 'error']);
  const ofRequest = requestId === undefined ? undefined : eq(searchMatches.requestId, requestId);
  // Nobody reviews for an archived request, so its pair must not hold the advert back; a paused one comes back.
  const stillToSay = and(
    inArray(searchMatches.state, ['waiting', 'taken']),
    inArray(
      searchMatches.requestId,
      db
        .select({ id: searchRequests.id })
        .from(searchRequests)
        .where(and(eq(searchRequests.roomId, roomId), ne(searchRequests.state, 'archived'))),
    ),
  );

  const turnedDown =
    requestId === undefined
      ? // nothing found it, and no review is still to say
        notExists(pairs(or(isFinding(now), stillToSay)))
      : or(
          exists(pairs(ofRequest, not(isFinding(now)), reviewed)),
          and(
            notExists(pairs(ofRequest)),
            sql`exists (select 1 from json_each(${searchItems.seenBy}) where value = ${requestId})`,
          ),
        );
  const where = and(
    eq(searchItems.roomId, roomId),
    isNull(searchItems.sameAsId),
    gt(searchItems.expiresAt, now),
    inArray(searchItems.screenState, ['done', 'error']),
    turnedDown,
    hasWords(filter.query ?? ''),
  );
  const [{ total }] = await db.select({ total: count() }).from(searchItems).where(where);
  const [last] =
    after === null
      ? []
      : await db
          .select({ receivedAt: searchItems.receivedAt, id: searchItems.id })
          .from(searchItems)
          .where(and(eq(searchItems.id, after), eq(searchItems.roomId, roomId)));
  const below = last && sql`(${searchItems.receivedAt}, ${searchItems.id}) < (${last.receivedAt}, ${last.id})`;

  // One more than is shown tells whether the list goes on.
  const found = await db
    .select({
      itemId: searchItems.id,
      text: searchItems.text,
      authorName: searchItems.authorName,
      url: searchItems.url,
      postedAt: searchItems.postedAt,
      receivedAt: searchItems.receivedAt,
      source: sourceColumns,
      otherSources: otherSourcesOf(roomId),
      similar: searchItems.similar,
      screenState: searchItems.screenState,
    })
    .from(searchItems)
    .innerJoin(searchSources, and(eq(searchSources.id, searchItems.sourceId), eq(searchSources.roomId, roomId)))
    .where(and(where, below))
    .orderBy(desc(searchItems.receivedAt), desc(searchItems.id))
    .limit(REJECTED_PAGE + 1);
  const items = found.slice(0, REJECTED_PAGE);

  const reviews = items.length
    ? await db
        .select({
          itemId: searchMatches.itemId,
          matchId: searchMatches.id,
          requestId: searchMatches.requestId,
          requestTitle: searchRequests.title,
          state: searchMatches.state,
          explanation: searchMatches.explanation,
        })
        .from(searchMatches)
        .innerJoin(searchRequests, and(eq(searchRequests.id, searchMatches.requestId), eq(searchRequests.roomId, roomId)))
        .where(
          and(
            eq(searchMatches.roomId, roomId),
            inArray(
              searchMatches.itemId,
              items.map((item) => item.itemId),
            ),
            reviewed,
            not(isFinding(now)),
            ofRequest,
          ),
        )
        .orderBy(asc(searchMatches.requestId))
    : [];
  const byItem = new Map<number, Rejected['reviews']>();
  for (const { itemId, ...review } of reviews) {
    const list = byItem.get(itemId);
    if (list) list.push(review);
    else byItem.set(itemId, [review]);
  }

  const rows = items.map(({ screenState, text, ...item }): Rejected => ({
    ...item,
    text: text ?? '',
    failed: screenState === 'error',
    reviews: byItem.get(item.itemId) ?? [],
  }));
  return { rows, total, next: found.length > rows.length ? rows[rows.length - 1].itemId : null, fromStart: !last };
}

/** `reason`: null when not given, empty to erase it. `removed`: the finding is gone together with its mark. */
export async function rateMatch(
  db: Db,
  matchId: number,
  rating: SearchRating,
  reason: string | null,
  userId: number,
  now: number,
): Promise<{ removed: boolean }> {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const own = and(eq(searchMatches.id, matchId), eq(searchMatches.roomId, roomId));
    const [match] = await tx
      .select({
        reason: searchMatches.reason,
        state: searchMatches.state,
        verdict: searchMatches.verdict,
        rating: searchMatches.rating,
        ratingReason: searchMatches.ratingReason,
        itemExpiresAt: searchItems.expiresAt,
      })
      .from(searchMatches)
      .innerJoin(searchItems, and(eq(searchItems.id, searchMatches.itemId), eq(searchItems.roomId, roomId)))
      .where(own);
    if (!match) throw new AppError('search.errors.notFound');

    // Taken by hand and not reviewed yet: with the mark withdrawn there is nothing to review it for.
    if (rating !== 'good' && match.reason === 'manual' && match.state !== 'done') {
      await tx.delete(searchMatches).where(own);
      return { removed: true };
    }
    if (rating === 'none') {
      const found = match.verdict === 'fits' || match.verdict === 'maybe';
      await tx
        .update(searchMatches)
        .set({
          rating,
          ratingReason: null,
          ratedByUserId: null,
          ratedAt: null,
          expiresAt: found ? now + FINDING_TTL_MS : match.itemExpiresAt,
        })
        .where(own);
      return { removed: false };
    }
    // The same mark without a reason, as from a page shown before it was given, takes nothing back.
    const keepReason = reason === null && rating === match.rating;
    await tx
      .update(searchMatches)
      .set({
        rating,
        ratingReason: keepReason ? match.ratingReason : cutText(reason?.trim() ?? '', RATING_REASON_MAX) || null,
        ratedByUserId: userId,
        ratedAt: now,
        expiresAt: null,
      })
      .where(own);
    return { removed: false };
  }, IMMEDIATE);
}

export async function hideMatch(db: Db, matchId: number, hidden: boolean): Promise<void> {
  const roomId = db.roomId;
  await db.transaction(async (tx) => {
    const changed = await tx
      .update(searchMatches)
      .set({ hidden })
      .where(and(eq(searchMatches.id, matchId), eq(searchMatches.roomId, roomId)))
      .returning({ id: searchMatches.id });
    if (!changed.length) throw new AppError('search.errors.notFound');
  }, IMMEDIATE);
}

/** A person says a rejected advert does suit a request. */
export async function promoteItem(db: Db, itemId: number, requestId: number, userId: number, now: number): Promise<void> {
  const roomId = db.roomId;
  await db.transaction(async (tx) => {
    const [item] = await tx
      .select({ id: searchItems.id })
      .from(searchItems)
      .where(and(eq(searchItems.id, itemId), eq(searchItems.roomId, roomId), isNull(searchItems.sameAsId)));
    const [request] = await tx
      .select({ state: searchRequests.state })
      .from(searchRequests)
      .where(and(eq(searchRequests.id, requestId), eq(searchRequests.roomId, roomId)));
    if (!item || !request) throw new AppError('search.errors.notFound');
    if (request.state === 'archived') throw new AppError('search.errors.archived');

    const [match] = await tx
      .select({
        id: searchMatches.id,
        state: searchMatches.state,
        rating: searchMatches.rating,
        ratingReason: searchMatches.ratingReason,
      })
      .from(searchMatches)
      .where(and(eq(searchMatches.roomId, roomId), eq(searchMatches.requestId, requestId), eq(searchMatches.itemId, itemId)));
    const mark = { rating: 'good', ratedByUserId: userId, ratedAt: now, expiresAt: null } as const;
    if (!match) {
      await tx
        .insert(searchMatches)
        .values({ ...mark, roomId, requestId, itemId, reason: 'manual', state: 'waiting', createdAt: now });
      return;
    }
    // The program failed to find it and a person did: counted as theirs, and dropped if they take the mark back.
    const requeue =
      match.state === 'error'
        ? ({ reason: 'manual', state: 'waiting', attempts: 0, claimToken: null, claimUntil: null } as const)
        : {};
    // Asked again from a page that has not seen the reason, it takes nothing back: as in `rateMatch`.
    const ratingReason = match.rating === 'good' ? match.ratingReason : null;
    await tx
      .update(searchMatches)
      .set({ ...mark, ...requeue, ratingReason, hidden: false })
      .where(and(eq(searchMatches.id, match.id), eq(searchMatches.roomId, roomId)));
  }, IMMEDIATE);
}

/** Whether the room has been given any advert: an empty screen says what to do next by it. */
export async function hasAdverts(db: Db): Promise<boolean> {
  const rows = await db.select({ id: searchItems.id }).from(searchItems).where(eq(searchItems.roomId, db.roomId)).limit(1);
  return rows.length > 0;
}
