import { and, eq, inArray, or } from 'drizzle-orm';
import type { Db } from '@/db';
import { searchItems, searchMatches, searchRequests } from '@/db/schema';
import type { SearchAi } from './ai/types';
import { callWithBudget } from './budget';
import { countForSources } from './counters';
import { readScreen, requestsForOneCall, screenCall } from './prompts';
import { claimItems, failClaim, releaseClaim, type ItemsClaim } from './queue';
import { activeRequests } from './requests';
import { giveBack, type Step } from './step';
import { utcDay } from './time';

/*
 * The quick screen: one call says which requests each advert of a batch could suit, and a pair
 * is made for every such request, to be reviewed in detail. A call takes minutes. Meanwhile
 * adverts and requests come and go, and the claim itself can run out, so the answer is saved
 * only to the rows that are still ours, by the requests as they are at that moment.
 */

const IMMEDIATE = { behavior: 'immediate' } as const;

/** Screens the next batch of adverts; null when none is waiting. */
export async function screenNext(db: Db, ai: SearchAi, clock: () => number): Promise<Step | null> {
  const claim = await claimItems(db, clock());
  if (!claim) return null;
  const { token, items } = claim;

  const requests = await activeRequests(db);
  if (requests.length === 0) {
    await releaseClaim(db, 'screen', token);
    return { worked: 0, stop: 'noRequests', unread: false };
  }

  const unseen = requests.filter(({ id }) => !claim.seenBy.includes(id));
  if (unseen.length === 0) {
    const suitsNothingNew = new Map<number, number[]>(items.map(({ id }) => [id, []]));
    return { worked: await save(db, claim, [], suitsNothingNew, clock()), stop: null, unread: false };
  }

  // The requests left out here have not seen the advert, so it stays in the queue for them.
  const shown = requestsForOneCall(unseen);
  const result = await callWithBudget(db, ai, {
    step: 'screen',
    requestId: null,
    call: screenCall(shown, items),
    now: clock(),
  });
  if (!result.ok) return giveBack(db, 'screen', token, result);

  const suits = new Map<number, number[]>();
  for (const [place, named] of readScreen(result.data, shown.length, items.length).entries()) {
    if (named) suits.set(items[place].id, named.map((request) => shown[request].id));
  }
  const shownIds = shown.map(({ id }) => id);
  const worked = suits.size > 0 ? await save(db, claim, shownIds, suits, clock()) : 0;
  // What is saved is no longer held by the claim, so only the adverts without an answer lose a try.
  if (suits.size < items.length) await failClaim(db, 'screen', token);
  return { worked, stop: null, unread: suits.size === 0 };
}

/**
 * Saves a look of the requests `shown` at the adverts: `suits` has the answered ones, each with
 * the requests it could suit. Returns how many adverts were still ours to save.
 */
async function save(
  db: Db,
  claim: ItemsClaim,
  shown: number[],
  suits: ReadonlyMap<number, number[]>,
  now: number,
): Promise<number> {
  const { roomId } = db;
  return db.transaction(async (tx) => {
    const requests = await tx
      .select({ id: searchRequests.id, state: searchRequests.state })
      .from(searchRequests)
      .where(
        and(
          eq(searchRequests.roomId, roomId),
          or(eq(searchRequests.state, 'active'), inArray(searchRequests.id, shown)),
        ),
      );
    const existing = new Set(requests.map(({ id }) => id));
    // In ascending order: a claim takes together the adverts whose lists are the same text.
    const seenBy = [...new Set([...claim.seenBy, ...shown.filter((id) => existing.has(id))])].sort((x, y) => x - y);
    const toBeSeen = requests.some(({ id, state }) => state === 'active' && !seenBy.includes(id));

    const saved = await tx
      .update(searchItems)
      .set({ screenState: toBeSeen ? 'waiting' : 'done', seenBy, attempts: 0, claimToken: null, claimUntil: null })
      .where(
        and(
          eq(searchItems.roomId, roomId),
          eq(searchItems.claimToken, claim.token),
          eq(searchItems.screenState, 'taken'),
          inArray(searchItems.id, [...suits.keys()]),
        ),
      )
      .returning({ id: searchItems.id, sourceId: searchItems.sourceId, expiresAt: searchItems.expiresAt });

    const found = saved.map(({ id, sourceId, expiresAt }) => ({
      sourceId,
      pairs: (suits.get(id) ?? [])
        .filter((requestId) => existing.has(requestId))
        .map((requestId) => ({ roomId, requestId, itemId: id, reason: 'screen' as const, createdAt: now, expiresAt })),
    }));
    const pairs = found.flatMap((advert) => advert.pairs);
    if (pairs.length > 0) {
      // A person may have made the same pair by hand; theirs stays as it is.
      await tx
        .insert(searchMatches)
        .values(pairs)
        .onConflictDoNothing({ target: [searchMatches.requestId, searchMatches.itemId] });
    }

    // An advert is counted once, at its first look. A look whose requests are all gone is not one yet.
    if (claim.seenBy.length === 0 && seenBy.length > 0) {
      const unsuited = found.filter((advert) => advert.pairs.length === 0);
      await countForSources(tx, utcDay(now), unsuited.map(({ sourceId }) => ({ roomId, sourceId, screenedOut: 1 })));
    }
    return saved.length;
  }, IMMEDIATE);
}
