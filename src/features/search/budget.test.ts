import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { BaseDb, Db } from '@/db';
import { searchRequests, searchUsage } from '@/db/schema';
import { addTestRoom, createBaseTestDb, createTestDb } from '@/test/db';
import { createFakeAi, type FakeStep } from './ai/fake';
import type { AiCall, AiUsage } from './ai/types';
import { callWithBudget, costMicroUsd, monthSpend, reserveMicroUsd, type BudgetedCall } from './budget';
import { MICRO_PER_USD } from './const';
import { setSearchSettings } from './settings';

const MODEL = 'claude-opus-5-6';
const NOW = Date.UTC(2026, 11, 28, 12);
const schema = z.object({ answer: z.string() });
type Answer = z.infer<typeof schema>;

const call: AiCall<Answer> = {
  model: MODEL,
  effort: 'low',
  system: ['abc'],
  user: 'привет',
  schema,
  maxTokens: 1000,
};
const SCHEMA_BYTES = Buffer.byteLength(JSON.stringify(z.toJSONSchema(schema)));
/** (15 bytes of text + the schema + 4000) x $5 + 1000 x $20, per million tokens. */
const RESERVE = (15 + SCHEMA_BYTES + 4000) * 5 + 20_000;
const DATA: Answer = { answer: 'yes' };

const input = (over: Partial<BudgetedCall<Answer>> = {}): BudgetedCall<Answer> => ({
  step: 'screen',
  requestId: null,
  call,
  now: NOW,
  ...over,
});

const usage = (over: Partial<AiUsage> = {}): AiUsage => ({
  inputTokens: 0,
  cacheWriteTokens: 0,
  cacheReadTokens: 0,
  outputTokens: 0,
  ...over,
});

const rows = (db: Db) => db.select().from(searchUsage).where(eq(searchUsage.roomId, db.roomId)).orderBy(searchUsage.id);

async function spend(db: Db, costMicro: number, over: { month?: string; state?: 'reserved' | 'done' } = {}) {
  await db.insert(searchUsage).values({
    roomId: db.roomId,
    month: over.month ?? '2026-12',
    day: '2026-12-01',
    step: 'screen',
    model: MODEL,
    state: over.state ?? 'done',
    costMicroUsd: costMicro,
    createdAt: 1,
  });
}

const enable = (db: Db, monthlyLimitUsd = 1) => setSearchSettings(db, { enabled: true, monthlyLimitUsd });

describe('costMicroUsd', () => {
  it('prices each kind of token', () => {
    const million = 1_000_000;
    expect(costMicroUsd(MODEL, usage({ inputTokens: million }))).toBe(4_000_000);
    expect(costMicroUsd(MODEL, usage({ cacheWriteTokens: million }))).toBe(5_000_000);
    expect(costMicroUsd(MODEL, usage({ cacheReadTokens: million }))).toBe(200_000);
    expect(costMicroUsd(MODEL, usage({ outputTokens: million }))).toBe(20_000_000);
  });

  it('rounds up, once, over the whole call', () => {
    expect(costMicroUsd(MODEL, usage({ cacheReadTokens: 1 }))).toBe(1);
    expect(costMicroUsd(MODEL, usage())).toBe(0);
    // 3 x 4 + 7 x 5 + 11 x 0.2 + 13 x 20 = 309.2
    const mixed = usage({ inputTokens: 3, cacheWriteTokens: 7, cacheReadTokens: 11, outputTokens: 13 });
    expect(costMicroUsd(MODEL, mixed)).toBe(310);
  });

  it('knows nothing about other models', () => {
    expect(costMicroUsd('claude-unknown', usage({ inputTokens: 1 }))).toBeNull();
    expect(costMicroUsd('constructor', usage())).toBeNull();
    expect(costMicroUsd('toString', usage())).toBeNull();
  });
});

describe('reserveMicroUsd', () => {
  it('counts the prompt at the dearest input price and the whole output allowance', () => {
    expect(reserveMicroUsd(call)).toBe(RESERVE);
  });

  it('counts bytes, not characters, over every system block', () => {
    const base = { model: MODEL, system: [], user: '', maxTokens: 0, schema };
    const empty = (SCHEMA_BYTES + 4000) * 5;
    expect(reserveMicroUsd(base)).toBe(empty);
    expect(reserveMicroUsd({ ...base, user: 'ы'.repeat(100) })).toBe(empty + 1000);
    expect(reserveMicroUsd({ ...base, system: ['ы'.repeat(50), 'a'.repeat(100)] })).toBe(empty + 1000);
  });

  it('grows with the context just as with the same words in the user part', () => {
    const examples = 'ы'.repeat(3000);
    const reserved = reserveMicroUsd({ ...call, context: examples });
    expect(reserved).toBe(reserveMicroUsd({ ...call, user: call.user + examples }));
    expect(reserved).toBe(RESERVE + 6000 * 5);
  });

  it('counts the schema of the answer, which is sent too', () => {
    const long = z.object({ answer: z.string().describe('ы'.repeat(3000)) });
    const bytes = Buffer.byteLength(JSON.stringify(z.toJSONSchema(long)));
    expect(bytes).toBeGreaterThan(6000);
    expect(reserveMicroUsd({ ...call, schema: long })).toBe(RESERVE + (bytes - SCHEMA_BYTES) * 5);
  });

  it('does not throw for a schema that has no JSON form', () => {
    expect(reserveMicroUsd({ ...call, schema: z.object({ when: z.date() }) })).toBe((15 + 4000) * 5 + 20_000);
  });

  it('is null for an unknown model', () => {
    expect(reserveMicroUsd({ ...call, model: 'claude-unknown' })).toBeNull();
  });
});

describe('monthSpend', () => {
  it('is zero when nothing was spent', async () => {
    expect(await monthSpend(await createTestDb(), '2026-12')).toBe(0);
  });

  it('adds up reserved and done rows of the month of the room', async () => {
    const base = await createBaseTestDb();
    const a = await addTestRoom(base, 'A');
    const b = await addTestRoom(base, 'B');
    await spend(a, 100);
    await spend(a, 20, { state: 'reserved' });
    await spend(a, 5000, { month: '2026-11' });
    await spend(b, 7000);
    expect(await monthSpend(a, '2026-12')).toBe(120);
  });
});

describe('callWithBudget', () => {
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
  });

  const nothing = (reason: string) => ({ ok: false, reason, spent: 'nothing' });

  it('does nothing without a key', async () => {
    await enable(db);
    const ai = createFakeAi([], { configured: false });
    expect(await callWithBudget(db, ai, input())).toEqual(nothing('noKey'));
    expect(ai.calls).toHaveLength(0);
    expect(await rows(db)).toHaveLength(0);
  });

  it('does not run a model without a price', async () => {
    await enable(db);
    const ai = createFakeAi([]);
    const result = await callWithBudget(db, ai, input({ call: { ...call, model: 'claude-unknown' } }));
    expect(result).toEqual(nothing('unknownModel'));
    expect(ai.calls).toHaveLength(0);
    expect(await rows(db)).toHaveLength(0);
  });

  it('refuses while the section was never set up or is switched off', async () => {
    const ai = createFakeAi([]);
    expect(await callWithBudget(db, ai, input())).toEqual(nothing('disabled'));
    await setSearchSettings(db, { enabled: false, monthlyLimitUsd: 100 });
    expect(await callWithBudget(db, ai, input())).toEqual(nothing('disabled'));
    expect(ai.calls).toHaveLength(0);
    expect(await rows(db)).toHaveLength(0);
  });

  it('lets a call through that fills the limit exactly', async () => {
    await enable(db);
    await spend(db, MICRO_PER_USD - RESERVE);
    const ai = createFakeAi([{ data: DATA }]);
    expect((await callWithBudget(db, ai, input())).ok).toBe(true);
  });

  it('refuses a call that would pass the limit by one millionth', async () => {
    await enable(db);
    await spend(db, MICRO_PER_USD - RESERVE + 1);
    const ai = createFakeAi([{ data: DATA }]);
    expect(await callWithBudget(db, ai, input())).toEqual(nothing('limit'));
    expect(ai.calls).toHaveLength(0);
    expect(await rows(db)).toHaveLength(1);
  });

  it('holds the reservation while the model is being asked', async () => {
    await enable(db);
    const seen: unknown[] = [];
    const ai = createFakeAi(async () => {
      seen.push(...(await rows(db)));
      return { data: DATA };
    });
    await callWithBudget(db, ai, input());
    expect(seen).toMatchObject([{ state: 'reserved', costMicroUsd: RESERVE, inputTokens: 0, outputTokens: 0 }]);
  });

  it('records what a successful call did cost and returns its answer', async () => {
    await enable(db);
    const [request] = await db
      .insert(searchRequests)
      .values({
        roomId: db.roomId,
        kind: 'other',
        title: 't',
        text: 't',
        brief: { looking: 't', author: '', geography: '', languages: '', extract: [] },
        updatedAt: 1,
      })
      .returning({ id: searchRequests.id });
    const spent = usage({ inputTokens: 100, cacheWriteTokens: 20, cacheReadTokens: 30, outputTokens: 40 });
    const ai = createFakeAi([{ data: DATA, usage: spent }]);
    const result = await callWithBudget(db, ai, input({ step: 'review', requestId: request.id }));
    expect(result).toEqual({ ok: true, data: DATA, usage: spent, model: MODEL });
    expect(await rows(db)).toEqual([
      expect.objectContaining({
        roomId: db.roomId,
        month: '2026-12',
        day: '2026-12-28',
        step: 'review',
        requestId: request.id,
        model: MODEL,
        state: 'done',
        // 100 x 4 + 20 x 5 + 30 x 0.2 + 40 x 20
        costMicroUsd: 1306,
        inputTokens: 150,
        outputTokens: 40,
        createdAt: NOW,
      }),
    ]);
  });

  it('prices by the model that was asked, not the one the answer names', async () => {
    await enable(db);
    const ai = createFakeAi([{ data: DATA, model: 'claude-unknown' }]);
    await callWithBudget(db, ai, input());
    // 1000 x 4 + 200 x 20
    expect(await rows(db)).toMatchObject([{ model: MODEL, state: 'done', costMicroUsd: 8000 }]);
  });

  const settled: Array<[string, FakeStep, object]> = [
    ['a failure the model was paid for', { fail: 'badOutput' }, { state: 'done', costMicroUsd: 8000, inputTokens: 1000, outputTokens: 200 }],
    ['a failure that cost nothing', { fail: 'rateLimited' }, { state: 'done', costMicroUsd: 0, inputTokens: 0, outputTokens: 0 }],
    ['a failure of unknown cost', { fail: 'network', spent: 'unknown' }, { state: 'reserved', costMicroUsd: RESERVE, inputTokens: 0, outputTokens: 0 }],
  ];

  it.each(settled)('settles %s', async (_name, step, row) => {
    await enable(db);
    const ai = createFakeAi([step]);
    const result = await callWithBudget(db, ai, input());
    expect(result.ok).toBe(false);
    expect(await rows(db)).toMatchObject([row]);
  });

  it('leaves a schema with no JSON form to the model layer, and frees the money it refuses', async () => {
    await enable(db);
    const ai = createFakeAi([{ fail: 'failed', spent: 'nothing' }]);
    const dated = z.object({ answer: z.string(), when: z.date() });
    expect(await callWithBudget(db, ai, input({ call: { ...call, schema: dated } }))).toEqual(nothing('failed'));
    expect(await rows(db)).toMatchObject([{ state: 'done', costMicroUsd: 0 }]);
  });

  it('keeps the reservation when the call throws', async () => {
    await enable(db);
    const ai = createFakeAi([{ throw: new Error('boom') }]);
    expect(await callWithBudget(db, ai, input())).toEqual({ ok: false, reason: 'failed', spent: 'unknown' });
    expect(await rows(db)).toMatchObject([{ state: 'reserved', costMicroUsd: RESERVE }]);
  });

  it('counts a kept reservation against the limit', async () => {
    await enable(db);
    await spend(db, MICRO_PER_USD - RESERVE);
    const ai = createFakeAi([{ fail: 'network', spent: 'unknown' }]);
    await callWithBudget(db, ai, input());
    expect(await callWithBudget(db, ai, input())).toEqual(nothing('limit'));
    expect(ai.calls).toHaveLength(1);
  });

  it('counts neither other months nor other rooms', async () => {
    const base: BaseDb = await createBaseTestDb();
    const a = await addTestRoom(base, 'A');
    const b = await addTestRoom(base, 'B');
    await enable(a);
    await spend(a, MICRO_PER_USD, { month: '2026-11' });
    await spend(b, MICRO_PER_USD);
    const ai = createFakeAi([{ data: DATA }]);
    expect((await callWithBudget(a, ai, input())).ok).toBe(true);
    expect(await rows(a)).toHaveLength(2);
    expect(await rows(b)).toHaveLength(1);
  });

  it('lets only one of two simultaneous calls through when only one fits', async () => {
    await enable(db);
    await spend(db, MICRO_PER_USD - RESERVE);
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // The first call keeps its reservation until the other one has been answered. A second call
    // that gets through does not wait, so that a broken check fails here instead of hanging.
    const ai = createFakeAi(async (_call, index) => {
      if (index === 0) await gate;
      return { data: DATA };
    });
    const both = [callWithBudget(db, ai, input()), callWithBudget(db, ai, input())];
    expect(await Promise.race(both)).toEqual(nothing('limit'));
    release();
    const results = await Promise.all(both);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(ai.calls).toHaveLength(1);
  });
});
