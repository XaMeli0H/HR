import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createFakeAi, FAKE_USAGE } from './fake';
import type { AiCall } from './types';

const call: AiCall<{ n: number }> = {
  model: 'claude-opus-5-6',
  effort: 'low',
  system: [],
  user: 'u',
  schema: z.object({ n: z.number() }),
  maxTokens: 100,
};

describe('createFakeAi', () => {
  it('plays the steps in order and records the calls', async () => {
    const ai = createFakeAi([{ data: { n: 1 } }, { data: { n: 2 }, usage: { outputTokens: 5 }, model: 'other' }]);
    expect(ai.configured).toBe(true);
    expect(await ai.call(call)).toEqual({ ok: true, data: { n: 1 }, usage: FAKE_USAGE, model: call.model });
    const second = { ...call, user: 'second' };
    expect(await ai.call(second)).toEqual({
      ok: true,
      data: { n: 2 },
      usage: { ...FAKE_USAGE, outputTokens: 5 },
      model: 'other',
    });
    expect(ai.calls).toEqual([call, second]);
  });

  it('answers badOutput, with the usage, for data of the wrong shape', async () => {
    const ai = createFakeAi([{ data: { n: 'x' }, usage: { inputTokens: 7 } }]);
    expect(await ai.call(call)).toEqual({ ok: false, reason: 'badOutput', spent: { ...FAKE_USAGE, inputTokens: 7 } });
  });

  it('charges the failures where the model answered and no others', async () => {
    for (const fail of ['refusal', 'cutOff', 'badOutput'] as const) {
      expect(await createFakeAi([{ fail }]).call(call), fail).toEqual({ ok: false, reason: fail, spent: FAKE_USAGE });
    }
    for (const fail of ['overloaded', 'rateLimited', 'spendLimit', 'auth', 'network', 'failed'] as const) {
      expect(await createFakeAi([{ fail }]).call(call), fail).toEqual({ ok: false, reason: fail, spent: 'nothing' });
    }
    expect(await createFakeAi([{ fail: 'network', spent: 'unknown' }]).call(call)).toEqual({
      ok: false,
      reason: 'network',
      spent: 'unknown',
    });
  });

  it('throws what a throw step holds', async () => {
    const boom = new Error('boom');
    await expect(createFakeAi([{ throw: boom }]).call(call)).rejects.toBe(boom);
  });

  it('fails loudly when the script runs out', async () => {
    const ai = createFakeAi([{ data: { n: 1 } }]);
    await ai.call(call);
    await expect(ai.call(call)).rejects.toThrow(/call 2/);
    expect(ai.calls).toHaveLength(2);
  });

  it('hands each call and its number to a handler', async () => {
    const seen: Array<[string, number]> = [];
    const ai = createFakeAi((asked, index) => {
      seen.push([asked.user, index]);
      return { data: { n: index } };
    });
    await ai.call(call);
    expect(await ai.call({ ...call, user: 'b' })).toMatchObject({ ok: true, data: { n: 1 } });
    expect(seen).toEqual([
      ['u', 0],
      ['b', 1],
    ]);
  });

  it('can stand for a missing key', () => {
    expect(createFakeAi([], { configured: false }).configured).toBe(false);
  });
});
