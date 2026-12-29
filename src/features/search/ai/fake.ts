import type { AiCall, AiFailure, AiResult, AiUsage, SearchAi } from './types';

/*
 * The stand-in model for tests: it answers from a script, costs nothing and remembers what it was asked.
 */

export type FakeStep =
  | { data: unknown; usage?: Partial<AiUsage>; model?: string }
  | { fail: AiFailure; spent?: AiUsage | 'nothing' | 'unknown' }
  | { throw: unknown };
export type FakeHandler = (call: AiCall<unknown>, index: number) => FakeStep | Promise<FakeStep>;
export type FakeAi = SearchAi & { readonly calls: AiCall<unknown>[] };

export const FAKE_USAGE: AiUsage = { inputTokens: 1000, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 200 };

/** Failures that come after the model has answered, so they are paid for. */
const ANSWERED: readonly AiFailure[] = ['refusal', 'cutOff', 'badOutput'];

export function createFakeAi(script: readonly FakeStep[] | FakeHandler, options: { configured?: boolean } = {}): FakeAi {
  const calls: AiCall<unknown>[] = [];

  async function stepFor(call: AiCall<unknown>, index: number): Promise<FakeStep> {
    if (typeof script === 'function') return script(call, index);
    if (index >= script.length) throw new Error(`fake AI: no step in the script for call ${index + 1}`);
    return script[index];
  }

  return {
    configured: options.configured ?? true,
    calls,
    async call<T>(input: AiCall<T>): Promise<AiResult<T>> {
      const index = calls.length;
      calls.push(input);
      const step = await stepFor(input, index);
      if ('throw' in step) throw step.throw;
      if ('fail' in step) {
        const spent = step.spent ?? (ANSWERED.includes(step.fail) ? { ...FAKE_USAGE } : 'nothing');
        return { ok: false, reason: step.fail, spent };
      }
      const usage = { ...FAKE_USAGE, ...step.usage };
      const parsed = input.schema.safeParse(step.data);
      if (!parsed.success) return { ok: false, reason: 'badOutput', spent: usage };
      return { ok: true, data: parsed.data, usage, model: step.model ?? input.model };
    },
  };
}
