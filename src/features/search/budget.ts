import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '@/db';
import type { SearchUsageState, SearchUsageStep } from '@/db/enums';
import { searchUsage } from '@/db/schema';
import { priceOf, type ModelPrice } from './ai/models';
import type { AiCall, AiResult, AiUsage, SearchAi } from './ai/types';
import { MICRO_PER_USD, RESERVE_MARGIN_TOKENS } from './const';
import { getSearchSettings } from './settings';
import { utcDay, utcMonth } from './time';

/*
 * The money of the search. Before a call, the most it can cost is set aside; after it, the
 * row gets what the call did cost. Money is counted in millionths of a dollar, and a price
 * is per million tokens, so tokens x price is divided by a million once, at the end.
 */

/** Prices are per this many tokens. */
const PER_TOKENS = 1_000_000;

type Sized = Pick<AiCall<unknown>, 'model' | 'system' | 'context' | 'user' | 'maxTokens' | 'schema'>;

function costAt(price: ModelPrice, usage: AiUsage): number {
  return Math.ceil(
    (usage.inputTokens * price.input +
      usage.cacheWriteTokens * price.cacheWrite +
      usage.cacheReadTokens * price.cacheRead +
      usage.outputTokens * price.output) /
      PER_TOKENS,
  );
}

/** The schema as it goes with the request; empty for one that has no JSON form and so is never sent. */
function schemaText(schema: Sized['schema']): string {
  try {
    return JSON.stringify(z.toJSONSchema(schema));
  } catch {
    return '';
  }
}

function reserveAt(price: ModelPrice, call: Sized): number {
  // A token is never shorter than a byte, so the bytes bound the number of tokens.
  const parts = [...call.system, call.context ?? '', call.user, schemaText(call.schema)];
  const bytes = parts.reduce((sum, part) => sum + Buffer.byteLength(part, 'utf8'), 0);
  return (
    Math.ceil(((bytes + RESERVE_MARGIN_TOKENS) * Math.max(price.cacheWrite, price.input)) / PER_TOKENS) +
    Math.ceil((call.maxTokens * price.output) / PER_TOKENS)
  );
}

/** What a call did cost, in millionths of a dollar; null for a model the price list does not know. */
export function costMicroUsd(model: string, usage: AiUsage): number | null {
  const price = priceOf(model);
  return price === null ? null : costAt(price, usage);
}

/** The most a call can cost; null for a model the price list does not know. */
export function reserveMicroUsd(call: Sized): number | null {
  const price = priceOf(call.model);
  return price === null ? null : reserveAt(price, call);
}

/** Everything the room spent or set aside in the month (`YYYY-MM`). */
export async function monthSpend(db: Db, month: string): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`COALESCE(SUM(${searchUsage.costMicroUsd}), 0)` })
    .from(searchUsage)
    .where(and(eq(searchUsage.roomId, db.roomId), eq(searchUsage.month, month)));
  return row.total;
}

export type BudgetRefusal = { ok: false; reason: 'noKey' | 'unknownModel' | 'disabled' | 'limit'; spent: 'nothing' };
export type BudgetedCall<T> = { step: SearchUsageStep; requestId: number | null; call: AiCall<T>; now: number };
export type BudgetResult<T> = AiResult<T> | BudgetRefusal;

const refusal = (reason: BudgetRefusal['reason']): BudgetRefusal => ({ ok: false, reason, spent: 'nothing' });

/**
 * Sets `amount` aside if the month still has room for it; the id of the new row, or null. One
 * statement, so that of two calls made at once the second sees what the first set aside.
 */
async function reserve(
  db: Db,
  input: { step: SearchUsageStep; requestId: number | null; model: string; now: number },
  amount: number,
  limit: number,
): Promise<number | null> {
  const month = utcMonth(input.now);
  const state: SearchUsageState = 'reserved';
  const [row] = await db.all<{ id: number }>(sql`
    INSERT INTO ${searchUsage}
      ("roomId", "month", "day", "step", "requestId", "model", "state", "costMicroUsd", "inputTokens", "outputTokens", "createdAt")
    SELECT ${db.roomId}, ${month}, ${utcDay(input.now)}, ${input.step}, ${input.requestId}, ${input.model}, ${state},
      ${amount}, 0, 0, ${input.now}
    WHERE (
      SELECT COALESCE(SUM(${searchUsage.costMicroUsd}), 0) FROM ${searchUsage}
      WHERE ${searchUsage.roomId} = ${db.roomId} AND ${searchUsage.month} = ${month}
    ) + ${amount} <= ${limit}
    RETURNING "id"`);
  return row ? row.id : null;
}

/** Writes what the call did cost over its reservation. */
async function settle(db: Db, id: number, price: ModelPrice, spent: AiUsage | 'nothing'): Promise<void> {
  const usage =
    spent === 'nothing' ? { inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0 } : spent;
  await db
    .update(searchUsage)
    .set({
      state: 'done',
      costMicroUsd: costAt(price, usage),
      inputTokens: usage.inputTokens + usage.cacheWriteTokens + usage.cacheReadTokens,
      outputTokens: usage.outputTokens,
    })
    .where(and(eq(searchUsage.roomId, db.roomId), eq(searchUsage.id, id)));
}

/**
 * The only way to ask the model for money: nothing is asked unless the most the call can cost
 * still fits into the room's monthly limit. A call whose cost stays unknown (no answer, an
 * exception, the process dying) keeps its reservation as spent.
 */
export async function callWithBudget<T>(db: Db, ai: SearchAi, input: BudgetedCall<T>): Promise<BudgetResult<T>> {
  const { step, requestId, call, now } = input;
  if (!ai.configured) return refusal('noKey');
  const price = priceOf(call.model);
  if (price === null) return refusal('unknownModel');
  const { enabled, monthlyLimitUsd } = await getSearchSettings(db);
  if (!enabled || monthlyLimitUsd === null) return refusal('disabled');

  const limit = monthlyLimitUsd * MICRO_PER_USD;
  const id = await reserve(db, { step, requestId, model: call.model, now }, reserveAt(price, call), limit);
  if (id === null) return refusal('limit');

  let result: AiResult<T>;
  try {
    result = await ai.call(call);
  } catch {
    return { ok: false, reason: 'failed', spent: 'unknown' };
  }

  const spent = result.ok ? result.usage : result.spent;
  if (spent !== 'unknown') await settle(db, id, price, spent);
  return result;
}
