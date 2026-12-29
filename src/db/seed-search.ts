import type { Db } from '@/db';
import {
  searchConditions,
  searchDailyRequests,
  searchDailySources,
  searchItems,
  searchMatches,
  searchRequests,
  searchSources,
  searchUsage,
  type SearchAnswer,
} from '@/db/schema';
import {
  ADVERTS,
  DAY_TOTALS,
  REQUESTS,
  SOURCES,
  type DemoAdvert,
  type DemoReview,
  type RequestKey,
  type Slot,
  type SourceKey,
} from '@/db/seed-search-data';
import { SEARCH_MODEL } from '@/features/search/ai/models';
import { DAY_MS, FINDING_TTL_MS, ITEM_TTL_MS } from '@/features/search/const';
import { fingerprint } from '@/features/search/fingerprint';
import { foldText } from '@/features/search/text';
import { utcDay, utcMonth } from '@/features/search/time';
import { decideVerdict } from '@/features/search/verdict';

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

/* What the calls cost: a request's text about a cent, a day's quick screen less, a detailed review a cent or two. */
const PARSE_MICRO_USD = 11_000;
const SCREEN_MICRO_USD = 2500;
const SCREEN_ADVERT_MICRO_USD = 250;
const REVIEW_ADVERT_MICRO_USD = 16_000;

const startOfDay = (ms: number) => Math.floor(ms / DAY_MS) * DAY_MS;
const isWeekend = (day: number) => [0, 6].includes(new Date(day).getUTCDay());
const mondayOf = (day: number) => day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS;

function workingDayBefore(day: number): number {
  let before = day - DAY_MS;
  while (isWeekend(before)) before -= DAY_MS;
  return before;
}

/**
 * The calendar of the demo. All of a day's events fall before noon UTC, so today counts only
 * from noon on: nothing may be dated after `now`.
 */
function calendar(now: number) {
  const monday = mondayOf(startOfDay(now));
  let last = startOfDay(now);
  if (now - last < 12 * HOUR_MS || isWeekend(last)) last = workingDayBefore(last);

  const dayOf = (slot: Slot): number => {
    if ('back' in slot) {
      let day = last;
      for (let i = 0; i < slot.back; i++) day = workingDayBefore(day);
      return day;
    }
    // What is still to come this week moves back to the last day.
    return Math.min(last, monday - slot.week * 7 * DAY_MS + slot.day * DAY_MS);
  };

  const days: number[] = [];
  for (let day = monday - 7 * 7 * DAY_MS; day <= last; day += DAY_MS) {
    if (!isWeekend(day)) days.push(day);
  }
  return { dayOf, days };
}

type Timed = DemoAdvert & { externalId: string; receivedAt: number };

type DayCounts = { day: string; source: SourceKey; received: number; repeats: number; dropped: number; screenedOut: number };
type ReviewCounts = { day: string; source: SourceKey; request: RequestKey; reviewed: number; fits: number; maybe: number; no: number };

function counters() {
  const sources = new Map<string, DayCounts>();
  const requests = new Map<string, ReviewCounts>();
  return {
    sources,
    requests,
    came(day: string, source: SourceKey, add: Partial<Pick<DayCounts, 'received' | 'repeats' | 'dropped' | 'screenedOut'>>) {
      const key = `${day}/${source}`;
      const row = sources.get(key) ?? { day, source, received: 0, repeats: 0, dropped: 0, screenedOut: 0 };
      row.received += add.received ?? 0;
      row.repeats += add.repeats ?? 0;
      row.dropped += add.dropped ?? 0;
      row.screenedOut += add.screenedOut ?? 0;
      sources.set(key, row);
    },
    reviewed(day: string, source: SourceKey, request: RequestKey, verdict: 'fits' | 'maybe' | 'no', count: number) {
      const key = `${day}/${source}/${request}`;
      const row = requests.get(key) ?? { day, source, request, reviewed: 0, fits: 0, maybe: 0, no: 0 };
      row.reviewed += count;
      row[verdict] += count;
      requests.set(key, row);
    },
  };
}

/** Adds what has been deleted since: what each working day brought besides the adverts still here. */
function addBackground(
  count: ReturnType<typeof counters>,
  days: readonly number[],
  here: ReadonlyMap<string, number>,
  now: number,
  firstRequestAt: number,
): void {
  days.forEach((start, i) => {
    const day = utcDay(start);
    const rest = Math.max(0, DAY_TOTALS[i % DAY_TOTALS.length] - (here.get(day) ?? 0));
    const gifts = Math.floor(rest * 0.15);
    const housing = Math.floor(rest * 0.3);
    const pasted = i % 4 === 3 && rest > 2 ? 1 : 0;
    const shares: [SourceKey, number][] = [
      ['jobs', rest - gifts - housing - pasted],
      ['housing', housing],
      ['gifts', gifts],
      ['pasted', pasted],
    ];
    for (const [source, received] of shares) {
      if (received === 0) continue;
      const repeats = received >= 4 ? 1 : 0;
      const dropped = received >= 6 ? 1 : 0;
      const sorted = received - repeats - dropped;
      // Only an advert old enough to be gone can have been reviewed and left no row.
      const gone = start >= firstRequestAt && start + ITEM_TTL_MS + DAY_MS <= now;
      const turnedDown = gone && source === 'jobs' ? Math.floor(sorted / 3) : 0;
      count.came(day, source, { received, repeats, dropped, screenedOut: sorted - turnedDown });
      if (turnedDown) count.reviewed(day, source, 'welders', 'no', turnedDown);
    }
  });
}

type UsageRow = { step: 'parse' | 'screen' | 'review'; request: RequestKey | null; cost: number; createdAt: number };

/**
 * The bill for what the demo shows and nothing more: early in a month it is almost nothing. Only
 * a detailed review is booked on a request, as the program does it.
 */
function usageRows(
  count: ReturnType<typeof counters>,
  days: readonly number[],
  requestedAt: readonly number[],
): UsageRow[] {
  const parsed = requestedAt.map(
    (createdAt): UsageRow => ({ step: 'parse', request: null, cost: PARSE_MICRO_USD, createdAt }),
  );
  const daily = days
    .filter((start) => start >= Math.min(...requestedAt))
    .flatMap((start): UsageRow[] => {
      const day = utcDay(start);
      const createdAt = start + 11 * HOUR_MS + 50 * MINUTE_MS;
      const screened = [...count.sources.values()]
        .filter((row) => row.day === day)
        .reduce((sum, row) => sum + row.received - row.repeats - row.dropped, 0);
      const reviews = REQUESTS.flatMap(({ key }): UsageRow[] => {
        const reviewed = [...count.requests.values()]
          .filter((row) => row.day === day && row.request === key)
          .reduce((sum, row) => sum + row.reviewed, 0);
        return reviewed ? [{ step: 'review', request: key, cost: reviewed * REVIEW_ADVERT_MICRO_USD, createdAt }] : [];
      });
      const cost = SCREEN_MICRO_USD + screened * SCREEN_ADVERT_MICRO_USD;
      return [{ step: 'screen', request: null, cost, createdAt }, ...reviews];
    });
  return [...parsed, ...daily];
}

/**
 * The demo of the search: a firm that has been looking for welders, a house and a sofa for a
 * while. Written as rows, not through the queue: the demo never calls the AI service and leaves
 * nothing to sort. Whether the room sees the section is the host's switch, not set here.
 */
export async function seedSearch(db: Db, userId: number, now: number): Promise<void> {
  const roomId = db.roomId;
  const { dayOf, days } = calendar(now);
  const createdAt = (age: number) => now - age * DAY_MS;

  const requestRows = await db
    .insert(searchRequests)
    .values(
      REQUESTS.map((request) => ({
        roomId,
        kind: request.kind,
        state: request.state,
        title: request.title,
        text: request.text,
        brief: request.brief,
        language: 'ru' as const,
        createdByUserId: userId,
        createdAt: createdAt(request.age),
        updatedAt: createdAt(request.age),
      })),
    )
    .returning({ id: searchRequests.id, title: searchRequests.title });
  const requestId = (key: RequestKey) =>
    requestRows.find((row) => row.title === REQUESTS.find((r) => r.key === key)!.title)!.id;

  const conditionRows = await db
    .insert(searchConditions)
    .values(
      REQUESTS.flatMap((request) =>
        request.conditions.map(({ kind, origin, text }, position) => ({
          roomId,
          requestId: requestId(request.key),
          kind,
          origin,
          text,
          position,
          createdAt: createdAt(request.age),
        })),
      ),
    )
    .returning({ id: searchConditions.id, requestId: searchConditions.requestId, position: searchConditions.position });
  conditionRows.sort((a, b) => a.requestId - b.requestId || a.position - b.position);
  const conditionsOf = (key: RequestKey) => {
    const own = conditionRows.filter((row) => row.requestId === requestId(key));
    return REQUESTS.find((r) => r.key === key)!.conditions.map((condition, i) => ({ ...condition, id: own[i].id }));
  };

  const sourceRows = await db
    .insert(searchSources)
    .values(
      SOURCES.map(({ title, url }) => ({
        roomId,
        kind: 'manual' as const,
        // As a paste names its place.
        externalId: foldText(title) || '-',
        title,
        url,
        createdAt: createdAt(56),
      })),
    )
    .returning({ id: searchSources.id, title: searchSources.title });
  const sourceId = (key: SourceKey) => sourceRows.find((row) => row.title === SOURCES.find((s) => s.key === key)!.title)!.id;

  const adverts: Timed[] = ADVERTS.map((advert, i) => ({
    ...advert,
    externalId: `demo-${i + 1}`,
    receivedAt: dayOf(advert.at) + 6 * HOUR_MS + i * 4 * MINUTE_MS,
  }));
  /* The requests an advert was screened for: those that were live when it came, and the one it was found for. */
  const seenBy = ({ receivedAt, review }: Timed) =>
    REQUESTS.filter(
      (r) => r.key === review?.request || (r.state === 'active' && createdAt(r.age) <= receivedAt),
    ).map((r) => requestId(r.key));

  const itemValues = (advert: Timed, source: SourceKey) => {
    const { textHash, contactsHash } = fingerprint(advert.text);
    return {
      roomId,
      sourceId: sourceId(source),
      externalId: advert.externalId,
      authorName: advert.author ?? null,
      authorKey: advert.author ? `manual:${foldText(advert.author)}` : null,
      receivedAt: advert.receivedAt,
      textHash,
      contactsHash,
      screenState: 'done' as const,
      expiresAt: advert.receivedAt + ITEM_TTL_MS,
    };
  };
  const itemRows = await db
    .insert(searchItems)
    .values(
      adverts.map((advert) => ({
        ...itemValues(advert, advert.source),
        text: advert.text,
        folded: foldText(advert.text),
        seenBy: seenBy(advert),
      })),
    )
    .returning({ id: searchItems.id, externalId: searchItems.externalId });
  const itemIds = new Map(itemRows.map((row) => [row.externalId, row.id]));

  const repeats = adverts.flatMap((advert) => (advert.repeatedIn ? [{ advert, source: advert.repeatedIn }] : []));
  await db.insert(searchItems).values(
    repeats.map(({ advert, source }) => ({
      ...itemValues(advert, source),
      sameAsId: itemIds.get(advert.externalId)!,
    })),
  );

  const count = counters();
  const here = new Map<string, number>();
  const came = (advert: Timed, source: SourceKey, add: { repeats?: number; screenedOut?: number }) => {
    const day = utcDay(advert.receivedAt);
    here.set(day, (here.get(day) ?? 0) + 1);
    count.came(day, source, { received: 1, ...add });
  };
  for (const advert of adverts) came(advert, advert.source, { screenedOut: !advert.review || advert.review.manual ? 1 : 0 });
  for (const { advert, source } of repeats) came(advert, source, { repeats: 1 });

  const matchOf = (advert: Timed, review: DemoReview, i: number) => {
    const conditions = conditionsOf(review.request);
    const title = SOURCES.find((s) => s.key === advert.source)!.title;
    const decision = decideVerdict(
      conditions,
      conditions.map(({ id, key }) => {
        const [answer, quote = null] = review.answers[key];
        return { conditionId: id, answer, quote };
      }),
      [advert.text, title],
      // the demo verdicts rest on the conditions alone
      'yes',
    );
    const answers: SearchAnswer[] = decision.answers;
    // Rated the same day, after all of the day's adverts have come.
    const ratedAt = review.rating ? startOfDay(advert.receivedAt) + 11 * HOUR_MS + i * MINUTE_MS : null;
    // One taken by hand is reviewed after it was taken.
    const createdAt = review.manual ? ratedAt! : advert.receivedAt + MINUTE_MS;
    const reviewedAt = createdAt + 2 * MINUTE_MS;
    const found = decision.verdict !== 'no';
    count.reviewed(utcDay(reviewedAt), advert.source, review.request, decision.verdict, 1);
    return {
      roomId,
      requestId: requestId(review.request),
      itemId: itemIds.get(advert.externalId)!,
      reason: review.manual ? ('manual' as const) : ('screen' as const),
      state: 'done' as const,
      requestVersion: 1,
      verdict: decision.verdict,
      score: decision.score,
      explanation: review.explanation,
      toClarify: review.toClarify ?? null,
      answers,
      facts: Object.entries(review.facts ?? {}).map(([key, value]) => ({ key, value })),
      contacts: (review.contacts ?? []).map(([type, value]) => ({ type, value })),
      rating: review.rating ?? ('none' as const),
      ratingReason: review.reason ?? null,
      ratedByUserId: review.rating ? userId : null,
      ratedAt,
      hidden: review.hidden ?? false,
      createdAt,
      reviewedAt,
      expiresAt: review.rating ? null : found ? reviewedAt + FINDING_TTL_MS : advert.receivedAt + ITEM_TTL_MS,
    };
  };
  await db
    .insert(searchMatches)
    .values(adverts.flatMap((advert, i) => (advert.review ? [matchOf(advert, advert.review, i)] : [])));

  const requestedAt = REQUESTS.map((request) => createdAt(request.age));
  addBackground(count, days, here, now, Math.min(...requestedAt));

  await db.insert(searchUsage).values(
    usageRows(count, days, requestedAt).map(({ step, request, cost, createdAt: at }) => ({
      roomId,
      month: utcMonth(at),
      day: utcDay(at),
      step,
      requestId: request && requestId(request),
      model: SEARCH_MODEL,
      state: 'done' as const,
      costMicroUsd: cost,
      // Split so that the tokens cost about what the row says, at the model's prices.
      inputTokens: Math.round((cost * 0.6) / 4),
      outputTokens: Math.round((cost * 0.4) / 20),
      createdAt: at,
    })),
  );

  await db
    .insert(searchDailySources)
    .values([...count.sources.values()].map(({ source, ...row }) => ({ ...row, roomId, sourceId: sourceId(source) })));
  await db.insert(searchDailyRequests).values(
    [...count.requests.values()].map(({ source, request, ...row }) => ({
      ...row,
      roomId,
      sourceId: sourceId(source),
      requestId: requestId(request),
    })),
  );
}
