import type { z } from 'zod';

/*
 * The one door to the model (docs/Поиск.md, "Обращения к ИИ"). Everything that asks the
 * model goes through `SearchAi`; there are two of them: the real one and a scripted one for
 * tests, so tests cost nothing and need no key.
 */

/** Tokens of one call, as the service counts them. */
export type AiUsage = {
  /** read at the full price (neither written to the prompt cache nor read from it) */
  inputTokens: number;
  /** written to the prompt cache */
  cacheWriteTokens: number;
  /** read from the prompt cache */
  cacheReadTokens: number;
  /** written by the model, its thinking included */
  outputTokens: number;
};

/** How hard the model thinks. */
export type AiEffort = 'low' | 'medium' | 'high';

export type AiCall<T> = {
  /** a model the price list knows (`ai/models.ts`); an unknown one is not run */
  model: string;
  effort: AiEffort;
  /** the constant part of the prompt (rules, conditions), first: the prompt cache keeps it */
  system: string[];
  /** other people's words that stay the same from call to call: data, so not in `system`, but cached like it */
  context?: string;
  /** the changing part: the adverts themselves */
  user: string;
  /** the answer must have this shape */
  schema: z.ZodType<T>;
  /** the most the model may write, its thinking included */
  maxTokens: number;
};

/**
 * Why a call gave nothing:
 * `refusal` the model refused; `cutOff` the answer did not fit in `maxTokens`; `badOutput`
 * the answer is not of the asked shape; `overloaded`, `rateLimited` the service is busy;
 * `spendLimit` no money can be spent: the account is empty, or the limit its owner has set or
 * the cap of its tier is reached; `auth` the key is wrong or may not do this;
 * `network` no answer came; `refused` the service turned the request itself down; `failed`
 * anything else.
 */
export type AiFailure = 'refusal' | 'cutOff' | 'badOutput' | 'overloaded' | 'rateLimited' | 'spendLimit' | 'auth' | 'network' | 'refused' | 'failed';

export type AiResult<T> =
  | { ok: true; data: T; usage: AiUsage; model: string }
  | {
      ok: false;
      reason: AiFailure;
      /**
       * What the failed call cost: its usage when the service did answer; `'nothing'` when
       * the service refused the call before running the model; `'unknown'` when it may have
       * been charged (the reservation then stays spent).
       */
      spent: AiUsage | 'nothing' | 'unknown';
    };

export interface SearchAi {
  /** false when there is no key: nothing is asked and nothing is reserved */
  readonly configured: boolean;
  call<T>(input: AiCall<T>): Promise<AiResult<T>>;
}
