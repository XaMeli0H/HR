import { createAnthropicAi } from './anthropic';
import type { SearchAi } from './types';

export { SEARCH_MODEL } from './models';
export type { AiCall, AiEffort, AiFailure, AiResult, AiUsage, SearchAi } from './types';

let instance: SearchAi | null = null;

/** The model of the program, made on the first use. */
export function searchAi(): SearchAi {
  instance ??= createAnthropicAi();
  return instance;
}
