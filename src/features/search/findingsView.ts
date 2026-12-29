/* What the screen of findings decides before it draws: the address, the tones, the links. Client-safe. */

import { webUrl } from './advert';
import type { FindingCounts, FindingsNarrow, FindingsShow } from './findings';
import { one, positive, type Params } from './params';
import type { QueueState } from './queue';
import type {
  SearchAnswer,
  SearchAnswerValue,
  SearchConditionKind,
  SearchContact,
  SearchMatchReason,
  SearchQueueState,
  SearchRequestState,
  SearchVerdict,
} from './types';

export const FINDINGS_SHOWS: readonly FindingsShow[] = ['new', 'good', 'bad', 'hidden'];
export const FINDINGS_VERDICTS = ['fits', 'maybe'] as const;

/** The new ones go on below the card `after` and have no page numbers; `page` is for the other tabs. */
export type FindingsQuery = FindingsNarrow & { show: FindingsShow; page: number; after?: number };

export function parseFindingsQuery(params: Params, requestIds: readonly number[]): FindingsQuery {
  const show = FINDINGS_SHOWS.find((s) => s === one(params, 'show')) ?? 'new';
  const requestId = positive(one(params, 'request'));
  const verdict = FINDINGS_VERDICTS.find((v) => v === one(params, 'verdict'));
  const after = show === 'new' ? positive(one(params, 'after')) : undefined;
  return {
    show,
    ...(requestId !== undefined && requestIds.includes(requestId) ? { requestId } : {}),
    ...(verdict ? { verdict } : {}),
    page: (show !== 'new' && positive(one(params, 'page'))) || 1,
    ...(after !== undefined ? { after } : {}),
  };
}

export function findingsHref({ show, requestId, verdict, page, after }: FindingsQuery): string {
  const query = new URLSearchParams();
  if (show !== 'new') query.set('show', show);
  if (requestId !== undefined) query.set('request', String(requestId));
  if (verdict) query.set('verdict', verdict);
  if (page > 1) query.set('page', String(page));
  if (after !== undefined) query.set('after', String(after));
  const text = query.toString();
  return text ? `/search?${text}` : '/search';
}

/** Where a choice in the filter leads. Takes the whole form: the choice before it may still be on its way to the address. */
export function filteredHref(show: FindingsShow, form: FormData): string {
  return findingsHref({
    show,
    requestId: positive(String(form.get('request') ?? '')),
    verdict: FINDINGS_VERDICTS.find((v) => v === form.get('verdict')),
    page: 1,
  });
}

export function sumFindingCounts(counts: ReadonlyMap<number, FindingCounts>, requestId?: number): FindingCounts {
  const sum = { new: 0, good: 0, bad: 0, hidden: 0 };
  for (const [id, row] of counts) {
    if (requestId !== undefined && id !== requestId) continue;
    for (const show of FINDINGS_SHOWS) sum[show] += row[show];
  }
  return sum;
}

export function answerTone(kind: SearchConditionKind, answer: SearchAnswerValue): 'success' | 'danger' | 'warning' | 'neutral' {
  if (answer === 'unknown') return kind === 'must' ? 'warning' : 'neutral';
  const wanted = kind === 'must' || kind === 'plus';
  if (answer === 'yes') return wanted ? 'success' : 'danger';
  if (kind === 'must') return 'danger';
  return kind === 'exclude' ? 'success' : 'neutral';
}

/**
 * «To be checked» although everything required is met: the program was told an excluding
 * condition holds but found no words for it in the advert, so it neither rejected nor approved.
 */
export function excludeDoubt(verdict: SearchVerdict | null, answers: readonly SearchAnswer[]): boolean {
  const musts = answers.filter((a) => a.kind === 'must');
  return verdict === 'maybe' && musts.length > 0 && musts.every((a) => a.answer === 'yes');
}

/** Taken by hand and not reviewed yet: withdrawing the mark removes such a finding. */
export function isUnreviewedByHand({ reason, state }: { reason: SearchMatchReason; state: SearchQueueState }): boolean {
  return reason === 'manual' && state !== 'done';
}

/**
 * Nobody reviews for a request that is not at work, so the word that a finding waits must name that
 * too, or the person waits for nothing. This is the ending of such a word.
 */
function notAtWork(request: SearchRequestState): '' | 'Paused' | 'Archived' {
  if (request === 'active') return '';
  return request === 'paused' ? 'Paused' : 'Archived';
}

/** What a finding without a conclusion waits for. */
export function waitingWord(state: SearchQueueState, request: SearchRequestState) {
  return state === 'error' ? 'failed' : (`waiting${notAtWork(request)}` as const);
}

/** The same beside an earlier conclusion, for a finding that is to be reviewed again. */
export function againWord(state: SearchQueueState, request: SearchRequestState) {
  return state === 'error' ? 'againFailed' : (`again${notAtWork(request)}` as const);
}

const PHONE_MIN = 6;
/** The longest international number; more digits are two numbers or not a number. */
const PHONE_MAX = 15;
/** From the first digit to a word, a comma or a semicolon: neither hours nor a second number are its digits. */
const NUMBER = /[\s(+]*\d[^\p{L},;]*/u;
/** How a number with its country code begins. */
const INTERNATIONAL = /^[\s(]*(\+|00)/;
const TELEGRAM = /^(?:(?:https?:\/\/)?(?:www\.)?t\.me\/@?|@)?([A-Za-z][A-Za-z0-9_]{4,31})\/?$/i;
/** Addresses of messengers, which people write without `https://`. */
const MESSENGER = /^(https?:\/\/)?(?:www\.)?(?:wa\.me|t\.me|telegram\.me)\/\S+$/i;
/** Messenger names written in place of a username. */
const APP_NAMES = new Set(['whatsapp', 'viber', 'telegram', 'signal', 'skype', 'imessage', 'facetime']);
// No `?`, `&`, `#` or `%`: they would add a subject or recipients to the letter.
const EMAIL = /^[^\s@?&#%]+@[^\s@?&#%]+\.[^\s@?&#%]+$/;

/** The digits of the number in the text, after a `+` when it is written with its country code. */
function phoneNumber(text: string): string | null {
  const number = NUMBER.exec(text)?.[0] ?? '';
  const prefix = INTERNATIONAL.exec(number)?.[0];
  const digits = number.slice(prefix?.length ?? 0).replace(/\D/g, '');
  if (digits.length < PHONE_MIN || digits.length > PHONE_MAX) return null;
  return prefix ? `+${digits}` : digits;
}

function messengerHref(text: string): string | null {
  const address = MESSENGER.exec(text);
  return address && webUrl(address[1] ? text : `https://${text}`);
}

/** Messengers find a person only by a number with its country code. */
function byNumber(address: string, text: string): string | null {
  const number = phoneNumber(text);
  return number?.startsWith('+') ? address + number.slice(1) : null;
}

function telegramHref(text: string): string | null {
  const name = TELEGRAM.exec(text)?.[1];
  if (name && !APP_NAMES.has(name.toLowerCase())) return `https://t.me/${name}`;
  return messengerHref(text) ?? byNumber('https://t.me/+', text);
}

/** The address a contact opens, or null when none can be built from what the advert says. */
export function contactHref({ type, value }: SearchContact): string | null {
  const text = value.trim();
  switch (type) {
    case 'phone':
    case 'viber': {
      const number = phoneNumber(text);
      return number && `tel:${number}`;
    }
    case 'telegram':
      return telegramHref(text);
    case 'whatsapp':
      return messengerHref(text) ?? byNumber('https://wa.me/', text);
    case 'email':
      return EMAIL.test(text) ? `mailto:${text}` : null;
    case 'link':
      return webUrl(text) ?? messengerHref(text);
    case 'other':
      return null;
  }
}

/** Adverts and matches the program has not finished with; new findings may still come of them. */
export function unreviewed({ waitingItems, waitingMatches, taken }: QueueState): number {
  return waitingItems + waitingMatches + taken;
}

export type FindingsEmpty =
  | 'noRequests'
  | 'noAdverts'
  | 'filtered'
  | 'analyzing'
  | 'paused'
  | 'noNew'
  | 'good'
  | 'bad'
  | 'hidden';

/** A filter is set, and without it this tab is not empty. */
export function filterHides({ show, requestId, verdict }: FindingsQuery, unfiltered: FindingCounts): boolean {
  return (requestId !== undefined || verdict !== undefined) && unfiltered[show] > 0;
}

/**
 * Which empty screen to show: the next step for a newcomer, else why this list is empty. The review
 * comes before the filter: what the filter asks for may be among the adverts not reviewed yet.
 */
export function findingsEmpty({
  query,
  requests,
  activeRequests,
  requestState,
  hasAdverts,
  pending,
  unfiltered,
}: {
  query: FindingsQuery;
  requests: number;
  activeRequests: number;
  /** of the request in the filter, when there is one */
  requestState?: SearchRequestState;
  hasAdverts: boolean;
  /** see `unreviewed` */
  pending: number;
  /** findings of all requests, whatever the filter */
  unfiltered: FindingCounts;
}): FindingsEmpty {
  if (!requests) return 'noRequests';
  if (!hasAdverts) return 'noAdverts';
  // Whether anybody reviews for this list: the request of the filter, or any request without one.
  const reviewed = requestState === undefined ? activeRequests > 0 : requestState === 'active';
  if (query.show === 'new' && pending && reviewed) return 'analyzing';
  if (filterHides(query, unfiltered)) return 'filtered';
  if (query.show !== 'new') return query.show;
  return pending && !activeRequests ? 'paused' : 'noNew';
}
