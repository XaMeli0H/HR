import type { SearchAnswerValue, SearchVerdict } from '@/db/enums';
import type { AiCall, AiFailure, AiResult, AiUsage, SearchAi } from '../ai/types';
import { costMicroUsd, reserveMicroUsd } from '../budget';
import { REVIEW_BATCH, SCREEN_BATCH } from '../const';
import { readReview, readScreen, requestsForOneCall, reviewCall, screenCall, type ReviewedAdvert } from '../prompts';
import type { RequestWithConditions } from '../requests';
import { decideVerdict, keepPresentContacts, quoteIsPresent } from '../verdict';
import { PROBE_SETS, type ProbeSet } from './probe';

/*
 * Runs the probe sets through the model with the calls the program itself makes, and counts how
 * often the recorded answers come back. Nothing is saved anywhere.
 */

/** One name for all sets: those in the files say «Пробный», which the model is not to see. */
export const SOURCE_TITLE = 'Чат объявлений';

/** Failures of one answer; after any other the next call would fare no better. */
const UNREAD: readonly AiFailure[] = ['refusal', 'cutOff', 'badOutput'];

type Advert = ProbeSet['adverts'][number];
export type Step = 'screen' | 'review';
export type Stop = 'limit' | 'unpriced' | 'interrupted' | AiFailure;
export type Progress = { step: Step; set: string; number: number; total: number; spentMicroUsd: number };
export type Options = { limitMicroUsd: number; only?: string; onStep?: (progress: Progress) => void };

export type Call = { step: Step; set: string; costMicroUsd: number; usage: AiUsage | null };
export type Note = { id: string; want: SearchVerdict; doubtful: boolean };
export type ConditionMiss = {
  text: string;
  /** what the model answered; `got` is what is left of it after the check of the quote */
  said: SearchAnswerValue | null;
  got: SearchAnswerValue;
  /** null for an advert off the topic, which has no recorded answers */
  want: SearchAnswerValue | null;
  quote: string | null;
  quoteFound: boolean;
};
export type Difference = Note & {
  got: SearchVerdict;
  conditions: ConditionMiss[];
  /**
   * what the model said of the advert being sought: when that is what put the verdict off, and
   * always for an advert off the topic that got through
   */
  sought?: SearchAnswerValue;
};
export type Tally = { right: number; total: number };

export type SetResult = {
  name: string;
  title: string;
  adverts: number;
  screen: { done: number; lost: Note[]; extra: Note[]; wrong: (Note & { others: string[] })[]; silent: Note[] };
  review: {
    done: number;
    silent: Note[];
    verdicts: Tally;
    answers: Tally;
    doubtful: Tally;
    /** adverts off the topic, and how many of them the detailed review would let through */
    offTopic: { passed: number; total: number };
    phones: { returned: number; total: number; missing: string[] };
    /** answers that did not stand because their quote is not in the advert */
    unquoted: number;
    differences: Difference[];
  };
};

export type Measurement = {
  sets: SetResult[];
  calls: Call[];
  stop: Stop | null;
  limitMicroUsd: number;
  /** what the call the limit did not let through could have cost */
  nextMicroUsd: number | null;
};

/** The request of a set as the program would read it from the base. */
function probeRequests(): RequestWithConditions[] {
  let conditionId = 0;
  return PROBE_SETS.map(({ request: { conditions, ...request } }, index) => {
    const id = index + 1;
    return {
      ...request,
      id,
      roomId: 1,
      vacancyId: null,
      state: 'active',
      version: 1,
      createdByUserId: null,
      createdAt: 0,
      updatedAt: 0,
      conditions: conditions.map(({ kind, text }, position) => ({
        id: ++conditionId,
        roomId: 1,
        requestId: id,
        kind,
        text,
        origin: 'user',
        state: 'active',
        position,
        createdAt: 0,
      })),
    };
  });
}

const emptyResult = ({ name, request, adverts }: ProbeSet): SetResult => ({
  name,
  title: request.title,
  adverts: adverts.length,
  screen: { done: 0, lost: [], extra: [], wrong: [], silent: [] },
  review: {
    done: 0,
    silent: [],
    verdicts: { right: 0, total: 0 },
    answers: { right: 0, total: 0 },
    doubtful: { right: 0, total: 0 },
    offTopic: { passed: 0, total: 0 },
    phones: { returned: 0, total: 0, missing: [] },
    unquoted: 0,
    differences: [],
  },
});

const note = ({ id, verdict, doubtful }: Advert): Note => ({ id, want: verdict, doubtful: doubtful !== undefined });
const asSent = ({ text }: Advert) => ({ sourceTitle: SOURCE_TITLE, text });

function batches<T>(items: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, n) => items.slice(n * size, (n + 1) * size));
}

// The invented numbers, Moldovan (at home or with the country code) and German; their last 8 digits tell them apart.
const PHONE = /(?<!\d)(?:(?:\+373 ?|0)60 ?000 ?0\d\d|\+49 30 23125 \d{3})(?!\d)/g;
const digits = (value: string) => value.replace(/\D/g, '');

function countScreen(set: SetResult, advert: Advert, named: number[] | null, own: number): void {
  const { screen } = set;
  screen.done += 1;
  if (!named) {
    screen.silent.push(note(advert));
    return;
  }
  const others = named.filter((place) => place !== own).map((place) => PROBE_SETS[place].name);
  if (others.length > 0) screen.wrong.push({ ...note(advert), others });
  if (!named.includes(own) && advert.verdict !== 'no') screen.lost.push(note(advert));
  if (named.includes(own) && advert.verdict === 'no') screen.extra.push(note(advert));
}

function countReview(
  set: SetResult,
  probe: ProbeSet,
  request: RequestWithConditions,
  advert: Advert,
  said: ReviewedAdvert | null,
): void {
  const { review } = set;
  review.done += 1;
  if (!said) {
    review.silent.push(note(advert));
    return;
  }
  const haystacks = [advert.text, SOURCE_TITLE];
  const { verdict, answers } = decideVerdict(request.conditions, said.answers, haystacks, said.sought);
  const passedOffTopic = !advert.relevant && verdict !== 'no';
  const decidedBySought =
    verdict !== advert.verdict &&
    said.sought !== 'yes' &&
    decideVerdict(request.conditions, said.answers, haystacks, 'yes').verdict !== verdict;
  const counted = advert.doubtful === undefined;

  const phones = advert.text.match(PHONE) ?? [];
  if (phones.length > 0) {
    const kept = keepPresentContacts(said.contacts, advert.text).map(({ value }) => digits(value));
    review.phones.total += 1;
    if (phones.every((phone) => kept.some((value) => value.endsWith(digits(phone).slice(-8))))) {
      review.phones.returned += 1;
    } else {
      review.phones.missing.push(advert.id);
    }
  }

  const misses = answers.flatMap(({ conditionId, kind, text, answer: got }, index): ConditionMiss[] => {
    const given = advert.answers[probe.request.conditions[index].key];
    const raw = said.answers.find((one) => one.conditionId === conditionId);
    if (raw && raw.answer !== got) review.unquoted += 1;
    const quote = raw && raw.answer !== 'unknown' ? raw.quote : null;
    const quoteFound = quote !== null && quoteIsPresent(quote, haystacks);
    const miss = { text, said: raw?.answer ?? null, got, quote, quoteFound };
    // Nothing is recorded for an advert off the topic: when it gets through, what could have
    // stopped it is told, here the conditions and below the word on whether it is sought.
    if (!given) {
      const decides = kind === 'must' || kind === 'exclude';
      return verdict !== advert.verdict && decides ? [{ ...miss, want: null }] : [];
    }
    // Only a `yes` moves a wish or an exclusion, so there `no` and `unknown` are the same.
    const same = kind === 'must' ? got === given.answer : (got === 'yes') === (given.answer === 'yes');
    if (counted) {
      review.answers.total += 1;
      if (same) review.answers.right += 1;
    }
    // An answer taken back for its quote is told of when the verdict is off, though it looks as expected.
    const takenBack = verdict !== advert.verdict && raw !== undefined && raw.answer !== got;
    return same && !takenBack ? [] : [{ ...miss, want: given.answer }];
  });

  if (!counted) {
    review.doubtful.total += 1;
    if (verdict === advert.verdict) review.doubtful.right += 1;
  } else if (advert.relevant) {
    review.verdicts.total += 1;
    if (verdict === advert.verdict) review.verdicts.right += 1;
  } else {
    review.offTopic.total += 1;
    if (verdict !== 'no') review.offTopic.passed += 1;
  }
  if (verdict !== advert.verdict || misses.length > 0) {
    const sought = passedOffTopic || decidedBySought ? { sought: said.sought } : {};
    review.differences.push({ ...note(advert), got: verdict, conditions: misses, ...sought });
  }
}

/** An empty total; `measure` fills it as it goes, so an interrupted run can still be told of. */
export function startMeasurement({ limitMicroUsd, only }: Options): Measurement {
  const sets = PROBE_SETS.filter((probe) => only === undefined || probe.name === only).map(emptyResult);
  return { sets, calls: [], stop: null, limitMicroUsd, nextMicroUsd: null };
}

/** Setting `stop` of `measurement` from outside keeps any further call from being made. */
export async function measure(
  ai: SearchAi,
  options: Options,
  measurement: Measurement = startMeasurement(options),
): Promise<Measurement> {
  const requests = probeRequests();
  const shown = requestsForOneCall(requests);
  const picked = measurement.sets.map((result) => {
    const place = PROBE_SETS.findIndex(({ name }) => name === result.name);
    return { probe: PROBE_SETS[place], place, result };
  });
  const { calls, limitMicroUsd } = measurement;
  const spent = () => calls.reduce((total, call) => total + call.costMicroUsd, 0);

  /** The answer of one call, null when it cannot be read; `stop` is set when there is nothing to count. */
  async function ask<T>(step: Step, set: string, call: AiCall<T>, number: number, total: number): Promise<T | null> {
    if (measurement.stop) return null;
    const reserve = reserveMicroUsd(call);
    if (reserve === null || spent() + reserve > limitMicroUsd) {
      measurement.stop = reserve === null ? 'unpriced' : 'limit';
      measurement.nextMicroUsd = reserve;
      return null;
    }
    // Entered before the call: one cut off midway may be paid for all the same.
    const record: Call = { step, set, costMicroUsd: reserve, usage: null };
    calls.push(record);
    let result: AiResult<T>;
    try {
      result = await ai.call(call);
    } catch {
      result = { ok: false, reason: 'failed', spent: 'unknown' };
    }
    const used = result.ok ? result.usage : result.spent;
    record.usage = typeof used === 'string' ? null : used;
    // The price of a call that reserved money is known.
    record.costMicroUsd = record.usage
      ? (costMicroUsd(call.model, record.usage) ?? reserve)
      : used === 'unknown'
        ? reserve
        : 0;
    options.onStep?.({ step, set, number, total, spentMicroUsd: spent() });
    if (result.ok) return result.data;
    if (!UNREAD.includes(result.reason)) measurement.stop = result.reason;
    return null;
  }

  for (const { probe, place, result } of picked) {
    const parts = batches(probe.adverts, SCREEN_BATCH);
    for (const [index, batch] of parts.entries()) {
      const call = screenCall(shown, batch.map(asSent));
      const data = await ask('screen', probe.name, call, index + 1, parts.length);
      if (measurement.stop) break;
      const named = data ? readScreen(data, shown.length, batch.length) : batch.map(() => null);
      batch.forEach((advert, n) => countScreen(result, advert, named[n], place));
    }
    if (measurement.stop) break;
  }

  for (const { probe, place, result } of picked) {
    const request = requests[place];
    const parts = batches(probe.adverts, REVIEW_BATCH);
    for (const [index, batch] of parts.entries()) {
      // No finding is rated yet, so there are no examples.
      const call = reviewCall(request, [], batch.map(asSent));
      const data = await ask('review', probe.name, call, index + 1, parts.length);
      if (measurement.stop) break;
      const said = data ? readReview(data, request, batch.length) : batch.map(() => null);
      batch.forEach((advert, n) => countReview(result, probe, request, advert, said[n]));
    }
  }

  return measurement;
}
