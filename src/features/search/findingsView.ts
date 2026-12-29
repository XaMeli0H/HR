/* What the screen of findings decides before it draws: the address, the tones, the links. Client-safe. */

import { webUrl } from './advert';
import type { FindingCounts, FindingsNarrow, FindingsShow } from './findings';
import type {
  SearchAnswer,
  SearchAnswerValue,
  SearchConditionKind,
  SearchContact,
  SearchMatchReason,
  SearchQueueState,
  SearchVerdict,
} from './types';

export const FINDINGS_SHOWS: readonly FindingsShow[] = ['new', 'good', 'bad', 'hidden'];
export const FINDINGS_VERDICTS = ['fits', 'maybe'] as const;

/** The new ones go on below the card `after` and have no page numbers; `page` is for the other tabs. */
export type FindingsQuery = FindingsNarrow & { show: FindingsShow; page: number; after?: number };

type Params = Record<string, string | string[] | undefined>;

/** A positive whole number written plainly; anything else is no number. */
const positive = (value: string | undefined) => (value && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : undefined);

export function parseFindingsQuery(params: Params, requestIds: readonly number[]): FindingsQuery {
  const one = (name: string) => {
    const value = params[name];
    return Array.isArray(value) ? value[0] : value;
  };
  const show = FINDINGS_SHOWS.find((s) => s === one('show')) ?? 'new';
  const requestId = positive(one('request'));
  const verdict = FINDINGS_VERDICTS.find((v) => v === one('verdict'));
  const after = show === 'new' ? positive(one('after')) : undefined;
  return {
    show,
    ...(requestId !== undefined && requestIds.includes(requestId) ? { requestId } : {}),
    ...(verdict ? { verdict } : {}),
    page: (show !== 'new' && positive(one('page'))) || 1,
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

const PHONE_MIN = 6;
/** The longest international number; more digits are two numbers or not a number. */
const PHONE_MAX = 15;
/** From the first digit to the next word: the hours after a number are not its digits. */
const NUMBER = /[\s(+]*\d[^\p{L}]*/u;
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

/** Which empty screen to show: the next step for a newcomer, else why this list is empty. */
export function findingsEmpty({
  query,
  requests,
  activeRequests,
  hasAdverts,
  pending,
  unfiltered,
}: {
  query: FindingsQuery;
  requests: number;
  activeRequests: number;
  hasAdverts: boolean;
  /** adverts and matches the program has not finished with */
  pending: number;
  /** findings of all requests, whatever the filter */
  unfiltered: FindingCounts;
}): FindingsEmpty {
  if (!requests) return 'noRequests';
  if (!hasAdverts) return 'noAdverts';
  if ((query.requestId !== undefined || query.verdict) && unfiltered[query.show] > 0) return 'filtered';
  if (query.show !== 'new') return query.show;
  if (!pending) return 'noNew';
  return activeRequests ? 'analyzing' : 'paused';
}
