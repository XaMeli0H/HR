/*
 * The models the search may ask and what they cost. A model without a price here is not run:
 * its spending could not be counted against the room's limit.
 */

/** The model the search asks. */
export const SEARCH_MODEL = 'claude-opus-5-6';

/** Millionths of a US dollar per million tokens. */
export type ModelPrice = { input: number; output: number; cacheRead: number; cacheWrite: number };

/** Prices checked 2026-12-28. `cacheWrite` is the price of the 5-minute cache. */
export const MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
  'claude-opus-5-6': { input: 4_000_000, output: 20_000_000, cacheRead: 200_000, cacheWrite: 5_000_000 },
};

export function priceOf(model: string): ModelPrice | null {
  return Object.hasOwn(MODEL_PRICES, model) ? MODEL_PRICES[model] : null;
}
