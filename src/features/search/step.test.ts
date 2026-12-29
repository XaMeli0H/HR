import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { searchItems, searchMatches, searchRequests, searchSources } from '@/db/schema';
import { createTestDb } from '@/test/db';
import type { AiUsage } from './ai/types';
import { CLAIM_MS, DAY_MS } from './const';
import type { QueueName } from './queue';
import { giveBack, type PortionStop } from './step';

const NOW = Date.UTC(2026, 11, 28, 12);
const USAGE: AiUsage = { inputTokens: 1000, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 200 };

type Unanswered = Parameters<typeof giveBack>[3];

let db: Db;
let sourceId: number;
let next = 0;

beforeEach(async () => {
  db = await createTestDb();
  const [source] = await db
    .insert(searchSources)
    .values({ roomId: db.roomId, kind: 'manual', externalId: 'chat', title: 'Chat' })
    .returning();
  sourceId = source.id;
});

/** A row of the queue held under the token, with one failed try behind it. */
async function addHeld(queue: QueueName, claimToken: string): Promise<number> {
  const claim = { claimToken, claimUntil: NOW + CLAIM_MS, attempts: 1 };
  next += 1;
  const [item] = await db
    .insert(searchItems)
    .values({
      roomId: db.roomId,
      sourceId,
      externalId: `x${next}`,
      text: 'A room to let',
      receivedAt: NOW,
      textHash: 'hash',
      expiresAt: NOW + DAY_MS,
      ...(queue === 'screen' ? { screenState: 'taken' as const, ...claim } : { screenState: 'done' as const }),
    })
    .returning();
  if (queue === 'screen') return item.id;

  const [request] = await db
    .insert(searchRequests)
    .values({
      roomId: db.roomId,
      kind: 'other',
      title: 'Flat',
      text: 'Flat',
      brief: { looking: 'flat', author: '', geography: '', languages: '', extract: [] },
      updatedAt: NOW,
    })
    .returning();
  const [match] = await db
    .insert(searchMatches)
    .values({ roomId: db.roomId, requestId: request.id, itemId: item.id, reason: 'screen', state: 'taken', ...claim })
    .returning();
  return match.id;
}

async function row(queue: QueueName, id: number) {
  if (queue === 'screen') {
    const { screenState: state, attempts, claimToken, claimUntil } = searchItems;
    const [item] = await db
      .select({ state, attempts, claimToken, claimUntil })
      .from(searchItems)
      .where(and(eq(searchItems.roomId, db.roomId), eq(searchItems.id, id)));
    return item;
  }
  const { state, attempts, claimToken, claimUntil } = searchMatches;
  const [match] = await db
    .select({ state, attempts, claimToken, claimUntil })
    .from(searchMatches)
    .where(and(eq(searchMatches.roomId, db.roomId), eq(searchMatches.id, id)));
  return match;
}

const refused = (reason: 'noKey' | 'unknownModel' | 'disabled' | 'limit'): Unanswered => ({
  ok: false,
  reason,
  spent: 'nothing',
});

/** `unread`: paid for, with nothing to take from the answer. */
const CASES: { result: Unanswered; counted: boolean; stop: PortionStop | null; unread?: true }[] = [
  { result: refused('noKey'), counted: false, stop: 'noKey' },
  { result: refused('unknownModel'), counted: false, stop: 'unknownModel' },
  { result: refused('disabled'), counted: false, stop: 'disabled' },
  { result: refused('limit'), counted: false, stop: 'limit' },
  { result: { ok: false, reason: 'auth', spent: 'nothing' }, counted: false, stop: 'auth' },
  { result: { ok: false, reason: 'spendLimit', spent: 'nothing' }, counted: false, stop: 'spendLimit' },
  { result: { ok: false, reason: 'overloaded', spent: 'nothing' }, counted: false, stop: 'busy' },
  { result: { ok: false, reason: 'overloaded', spent: 'unknown' }, counted: true, stop: 'busy' },
  { result: { ok: false, reason: 'rateLimited', spent: 'nothing' }, counted: false, stop: 'busy' },
  { result: { ok: false, reason: 'rateLimited', spent: 'unknown' }, counted: true, stop: 'busy' },
  { result: { ok: false, reason: 'network', spent: 'nothing' }, counted: false, stop: 'busy' },
  { result: { ok: false, reason: 'network', spent: 'unknown' }, counted: true, stop: 'busy' },
  { result: { ok: false, reason: 'failed', spent: 'nothing' }, counted: true, stop: 'failed' },
  { result: { ok: false, reason: 'failed', spent: 'unknown' }, counted: true, stop: 'failed' },
  { result: { ok: false, reason: 'refused', spent: 'nothing' }, counted: true, stop: 'refused' },
  { result: { ok: false, reason: 'refusal', spent: USAGE }, counted: true, stop: null, unread: true },
  { result: { ok: false, reason: 'cutOff', spent: USAGE }, counted: true, stop: null, unread: true },
  { result: { ok: false, reason: 'badOutput', spent: USAGE }, counted: true, stop: null, unread: true },
];

const TITLE = '$result.reason, spent $result.spent: the try counts — $counted, the portion stops — $stop';

describe.each(['screen', 'review'] as const)('giveBack to the queue of the %s', (queue) => {
  it.each(CASES)(TITLE, async ({ result, counted, stop, unread = false }) => {
    const mine = await addHeld(queue, 'mine');
    const other = await addHeld(queue, 'other');

    expect(await giveBack(db, queue, 'mine', result)).toEqual({ worked: 0, stop, unread });

    expect(await row(queue, mine)).toEqual({ state: 'waiting', attempts: counted ? 2 : 1, claimToken: null, claimUntil: null });
    // The rows of somebody else's claim are not ours to give back.
    expect(await row(queue, other)).toEqual({ state: 'taken', attempts: 1, claimToken: 'other', claimUntil: NOW + CLAIM_MS });
  });
});
