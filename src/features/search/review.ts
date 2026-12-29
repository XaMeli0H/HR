import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { searchItems, searchMatches } from '@/db/schema';
import type { SearchAi } from './ai/types';
import { callWithBudget, type BudgetResult } from './budget';
import { FINDING_TTL_MS } from './const';
import { countForRequest, type RequestCounts } from './counters';
import { getExamples } from './examples';
import { readReview, reviewCall, type Likeness, type ReviewAnswer, type ReviewedAdvert } from './prompts';
import { claimMatches, failClaim, type QueueMatch } from './queue';
import { getRequest, type RequestWithConditions } from './requests';
import { giveBack, type Step } from './step';
import { utcDay } from './time';
import { decideVerdict, keepPresentContacts } from './verdict';

/*
 * The detailed review: one call answers every condition of a request for a few adverts, and a
 * rule turns the answers into verdicts. A call takes minutes. Meanwhile people rate and hide
 * findings, change the request or delete it, and the claim itself can run out. So the answer is
 * saved only to the pairs that are still ours, under the conditions it was given for, and what
 * people said of a finding is never touched.
 */

const IMMEDIATE = { behavior: 'immediate' } as const;

/**
 * Likeness to the rated adverts moves a finding up or down the list; the verdict never depends on it.
 * The score has no upper limit: one would take the lift away from adverts that meet everything.
 */
const LIKENESS: Record<Likeness, number> = { accepted: 15, rejected: -30, neither: 0 };

/** Reviews the next batch of one request; null when none is waiting. */
export async function reviewNext(db: Db, ai: SearchAi, clock: () => number): Promise<Step | null> {
  const claim = await claimMatches(db, clock());
  if (!claim) return null;
  const { token, matches } = claim;

  const request = await getRequest(db, claim.requestId);
  // Deleted, and the pairs together with it: there is nothing to give back.
  if (!request) return { worked: 0, stop: null, unread: false };

  const call = reviewCall(request, await getExamples(db, request.id), matches);
  let result: BudgetResult<ReviewAnswer>;
  try {
    result = await callWithBudget(db, ai, { step: 'review', requestId: request.id, call, now: clock() });
  } catch (error) {
    // Money cannot be set aside for a request deleted a moment ago. Anything else is a real trouble.
    if (await getRequest(db, request.id)) throw error;
    return { worked: 0, stop: null, unread: false };
  }
  if (!result.ok) return giveBack(db, 'review', token, result);

  const reviews = readReview(result.data, request, matches.length).flatMap((said, place) =>
    said ? [judge(request, matches[place], said)] : [],
  );
  const worked = reviews.length > 0 ? await save(db, token, request, reviews, clock()) : 0;
  // What is saved is no longer held by the claim, so only the adverts without an answer lose a try.
  if (reviews.length < matches.length) await failClaim(db, 'review', token);
  return { worked, stop: null, unread: reviews.length === 0 };
}

type Review = ReturnType<typeof judge>;

/** Turns what the model said of an advert into what is written down for the pair. */
function judge(request: RequestWithConditions, match: QueueMatch, said: ReviewedAdvert) {
  const conditions = request.conditions.filter(({ state }) => state === 'active');
  const { verdict, score, answers } = decideVerdict(conditions, said.answers, [match.text, match.sourceTitle], said.sought);
  return {
    match,
    verdict,
    score: Math.max(0, score + LIKENESS[said.likeness]),
    explanation: said.explanation,
    toClarify: said.toClarify,
    answers,
    facts: said.facts,
    contacts: keepPresentContacts(said.contacts, match.text),
  };
}

/** Saves the reviews; returns how many of the pairs were still ours to save. */
async function save(
  db: Db,
  token: string,
  request: RequestWithConditions,
  reviews: readonly Review[],
  now: number,
): Promise<number> {
  const { roomId } = db;
  return db.transaction(async (tx) => {
    const adverts = await tx
      .select({ id: searchItems.id, expiresAt: searchItems.expiresAt })
      .from(searchItems)
      .where(and(eq(searchItems.roomId, roomId), inArray(searchItems.id, reviews.map(({ match }) => match.itemId))));
    const advertTerms = new Map(adverts.map(({ id, expiresAt }) => [id, expiresAt]));

    const counts = new Map<number, Required<RequestCounts>>();
    for (const { match, ...review } of reviews) {
      // A finding outlives its advert, a rejected one goes together with it.
      const term = review.verdict === 'no' ? advertTerms.get(match.itemId) : now + FINDING_TTL_MS;
      // The advert is deleted, and the pair with it.
      if (term === undefined) continue;
      const [saved] = await tx
        .update(searchMatches)
        .set({
          ...review,
          state: 'done',
          claimToken: null,
          claimUntil: null,
          attempts: 0,
          requestVersion: request.version,
          reviewedAt: now,
          // Rated, perhaps while the model was thinking, it is kept for as long as the request lives.
          expiresAt: sql`case when ${searchMatches.rating} <> 'none' then null else ${term} end`,
        })
        .where(
          and(
            eq(searchMatches.roomId, roomId),
            eq(searchMatches.id, match.id),
            eq(searchMatches.claimToken, token),
            eq(searchMatches.state, 'taken'),
          ),
        )
        .returning({ id: searchMatches.id });
      if (!saved) continue;

      const count = counts.get(match.sourceId) ?? { reviewed: 0, fits: 0, maybe: 0, no: 0 };
      count.reviewed += 1;
      count[review.verdict] += 1;
      counts.set(match.sourceId, count);
    }

    let worked = 0;
    for (const [sourceId, count] of counts) {
      await countForRequest(tx, roomId, utcDay(now), sourceId, request.id, count);
      worked += count.reviewed;
    }
    return worked;
  }, IMMEDIATE);
}
