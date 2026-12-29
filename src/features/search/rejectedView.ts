/* What the screen of the rejected adverts decides before it draws: the address, the reason, the choice. Client-safe. */

import type { Rejected } from './findings';
import { cutText } from './text';
import type { SearchRequestState } from './types';

export const REJECTED_QUERY_MAX = 200;
/** Lines of reviews in sight; the rest are folded. */
const REASONS_SHOWN = 3;

/** The list goes on below the advert `after`; without it, from the start. */
export type RejectedQuery = { query?: string; requestId?: number; after?: number };

type Params = Record<string, string | string[] | undefined>;

/** A positive whole number written plainly; anything else is no number. */
const positive = (value: string | undefined) => (value && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : undefined);

export function parseRejectedQuery(searchParams: Params, requestIds: readonly number[]): RejectedQuery {
  // A GET form writes empty values into the address too: they are no value.
  const one = (name: string) => {
    const value = searchParams[name];
    return Array.isArray(value) ? value[0] : value;
  };
  const query = cutText(one('q')?.trim() ?? '', REJECTED_QUERY_MAX);
  const requestId = positive(one('request'));
  const after = positive(one('after'));
  return {
    ...(query ? { query } : {}),
    ...(requestId !== undefined && requestIds.includes(requestId) ? { requestId } : {}),
    ...(after !== undefined ? { after } : {}),
  };
}

export function rejectedHref({ query, requestId, after }: RejectedQuery): string {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (requestId !== undefined) params.set('request', String(requestId));
  if (after !== undefined) params.set('after', String(after));
  const text = params.toString();
  return text ? `/search/rejected?${text}` : '/search/rejected';
}

export type ReasonLine = {
  matchId: number;
  title: string;
  status: 'explained' | 'error' | 'silent';
  explanation: string | null;
};
export type RejectionReason =
  | { kind: 'failed' }
  | { kind: 'screen' }
  | { kind: 'reviews'; first: ReasonLine[]; more: ReasonLine[] };

function reasonLine({ matchId, requestTitle, state, explanation }: Rejected['reviews'][number]): ReasonLine {
  const status = state === 'error' ? 'error' : explanation ? 'explained' : 'silent';
  return { matchId, title: requestTitle, status, explanation: status === 'explained' ? explanation : null };
}

/** Why the advert is among the rejected ones. */
export function rejectionReason({ failed, reviews }: Pick<Rejected, 'failed' | 'reviews'>): RejectionReason {
  if (failed) return { kind: 'failed' };
  if (!reviews.length) return { kind: 'screen' };
  const lines = reviews.map(reasonLine);
  return { kind: 'reviews', first: lines.slice(0, REASONS_SHOWN), more: lines.slice(REASONS_SHOWN) };
}

export type PromoteChoice = { id: number; title: string; paused: boolean };

/** The requests an advert can be taken for, and the one chosen beforehand: that of the filter. */
export function promoteChoices(
  requests: readonly { id: number; title: string; state: SearchRequestState }[],
  filteredId: number | undefined,
): { options: PromoteChoice[]; initial: number | undefined } {
  const options = requests
    .filter(({ state }) => state !== 'archived')
    .map(({ id, title, state }) => ({ id, title, paused: state === 'paused' }));
  return { options, initial: options.find(({ id }) => id === filteredId)?.id };
}
