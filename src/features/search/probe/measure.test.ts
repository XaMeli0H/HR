import { describe, expect, it } from 'vitest';
import { createFakeAi, FAKE_USAGE, type FakeStep } from '../ai/fake';
import type { AiCall } from '../ai/types';
import { reserveMicroUsd } from '../budget';
import { SCREEN_RULES } from '../prompts';
import { measure, SOURCE_TITLE, type Progress } from './measure';
import { PROBE_SETS, type ProbeSet } from './probe';
import { formatReport } from './report';

type Advert = ProbeSet['adverts'][number];
type Said = { c: number; quote: string | null; answer: 'yes' | 'no' | 'unknown' };

const recorded = new Map(
  PROBE_SETS.flatMap((set, place) => set.adverts.map((advert) => [advert.text, { set, place, advert }] as const)),
);
const sent = (call: AiCall<unknown>) =>
  (JSON.parse(call.user) as { n: number; text: string }[]).map(({ n, text }) => ({ n, ...recorded.get(text)! }));
const isScreen = (call: AiCall<unknown>) => call.system[0] === SCREEN_RULES;

const phones = (text: string) => text.match(/(?<!\d)(?:(?:\+373 ?|0)60 ?000 ?0\d\d|\+49 30 23125 \d{3})(?!\d)/g) ?? [];

function answersOf(set: ProbeSet, advert: Advert): Said[] {
  return set.request.conditions.map(({ key, kind }, index) => {
    const given = advert.answers[key];
    if (given) return { c: index + 1, ...given };
    // An advert off the topic is turned down by every must.
    return kind === 'must'
      ? { c: index + 1, answer: 'no', quote: advert.text }
      : { c: index + 1, answer: 'unknown', quote: null };
  });
}

type Tweaks = {
  /** the numbers of the requests named for an advert */
  named?: Record<string, number[]>;
  /** other answers by the key of the condition */
  answers?: Record<string, Record<string, Omit<Said, 'c'>>>;
  noPhone?: string[];
  /** other words on whether the advert is what is sought */
  sought?: Record<string, 'no' | 'unknown'>;
  /** adverts the model says nothing about */
  silent?: string[];
};

/** A model that knows the recorded answers, except for what `tweaks` change. */
const knowing =
  (tweaks: Tweaks = {}) =>
  (call: AiCall<unknown>): FakeStep => {
    const adverts = sent(call).filter(({ advert }) => !tweaks.silent?.includes(advert.id));
    if (isScreen(call)) {
      return {
        data: {
          adverts: adverts.map(({ n, place, advert }) => ({
            n,
            requests: tweaks.named?.[advert.id] ?? (advert.verdict === 'no' ? [] : [place + 1]),
          })),
        },
      };
    }
    return {
      data: {
        adverts: adverts.map(({ n, set, advert }) => ({
          n,
          sought: tweaks.sought?.[advert.id] ?? 'yes',
          answers: answersOf(set, advert).map((said) => ({
            ...said,
            ...tweaks.answers?.[advert.id]?.[set.request.conditions[said.c - 1].key],
          })),
          explanation: 'ok',
          toClarify: null,
          facts: [],
          contacts: tweaks.noPhone?.includes(advert.id)
            ? []
            : phones(advert.text).map((value) => ({ type: 'phone', value })),
          likeness: 'neither',
        })),
      },
    };
  };

const run = (tweaks?: Tweaks, limitUsd = 100) => measure(createFakeAi(knowing(tweaks)), { limitMicroUsd: limitUsd * 1_000_000 });
const ids = (rows: { id: string }[]) => rows.map(({ id }) => id);

describe('measure', () => {
  it('finds a model that answers as recorded right about everything', async () => {
    const { sets, stop } = await run();
    expect(stop).toBeNull();
    expect(sets.map(({ name }) => name)).toEqual(['candidates', 'house', 'sofa']);
    for (const [place, { screen, review, adverts }] of sets.entries()) {
      expect(adverts).toBe(PROBE_SETS[place].adverts.length);
      expect(screen).toEqual({ done: adverts, lost: [], extra: [], wrong: [], silent: [] });
      expect(review.done).toBe(adverts);
      expect(review.differences).toEqual([]);
      expect(review.offTopic.passed).toBe(0);
      expect(review.verdicts.right).toBe(review.verdicts.total);
      expect(review.answers.right).toBe(review.answers.total);
      expect(review.doubtful.right).toBe(review.doubtful.total);
      expect(review.phones.returned).toBe(review.phones.total);
    }
    const counted = PROBE_SETS[0].adverts.filter((advert) => advert.relevant && !advert.doubtful).length;
    expect(sets[0].review.verdicts.total).toBe(counted);
    expect(sets[0].review.answers.total).toBe(counted * PROBE_SETS[0].request.conditions.length);
    expect(sets[0].review.phones.total).toBe(PROBE_SETS[0].adverts.filter(({ text }) => phones(text).length).length);
  });

  it('tells a lost find, a wrong request and a needless review apart', async () => {
    const { sets } = await run({ named: { h01: [], h03: [3, 2], h02: [2] }, silent: ['s01'] });
    const [, house, sofa] = sets;
    expect(ids(house.screen.lost)).toEqual(['h01']);
    expect(ids(house.screen.extra)).toEqual(['h02']);
    expect(house.screen.wrong).toMatchObject([{ id: 'h03', others: ['sofa'] }]);
    expect(ids(sofa.screen.silent)).toEqual(['s01']);
    expect(ids(sofa.review.silent)).toEqual(['s01']);
    expect(sofa.screen.lost).toEqual([]);
  });

  it('compares what a person would see', async () => {
    const h01 = { place: { answer: 'no', quote: 'Haus in Großziethen' } } as const;
    const { sets } = await run({
      answers: {
        h01: { ...h01, commission: { answer: 'unknown', quote: null } },
        h03: { price: { answer: 'no', quote: 'о цене договоримся' } },
      },
    });
    const { differences, verdicts, answers } = sets[1].review;
    expect(differences).toMatchObject([
      { id: 'h01', got: 'no', want: 'fits', conditions: [{ got: 'no', want: 'yes', quoteFound: true }] },
      { id: 'h03', conditions: [{ got: 'no', want: 'unknown' }] },
    ]);
    // `no` for `unknown` at the exclude of h01 is no difference
    expect(differences[0].conditions).toHaveLength(1);
    expect(verdicts.total - verdicts.right).toBeGreaterThan(0);
    expect(answers.total - answers.right).toBe(2);
  });

  it('notes a quote that is not in the advert', async () => {
    const { sets } = await run({ answers: { h01: { rent: { answer: 'yes', quote: 'Сдаю дворец' } } } });
    expect(sets[1].review.differences).toMatchObject([
      { id: 'h01', got: 'maybe', conditions: [{ said: 'yes', got: 'unknown', want: 'yes', quoteFound: false }] },
    ]);
  });

  it('counts the adverts whose phone did not come back', async () => {
    const { sets } = await run({ noPhone: ['c04'] });
    const { phones: found } = sets[0].review;
    expect(found.missing).toEqual(['c04']);
    expect(found.returned).toBe(found.total - 1);
  });

  it('looks for the phones in all three sets and shows a lost German one', async () => {
    const german = PROBE_SETS[1].adverts.find(({ text }) => text.includes('+49'))!.id;
    const measurement = await run({ noPhone: [german] });
    expect(measurement.sets.map(({ review }) => review.phones.total)).toEqual([35, 17, 8]);
    expect(measurement.sets[1].review.phones.missing).toEqual([german]);
    expect(formatReport(measurement)).toContain(`Телефоны: 16 из 17; не вернулись: ${german}`);
  });

  it('tells what the model answered about an advert off the topic that it let through', async () => {
    const { set, advert } = [...recorded.values()].find((one) => one.place === 0 && !one.advert.relevant)!;
    const unsure = Object.fromEntries(
      set.request.conditions.map(({ key }) => [key, { answer: 'unknown' as const, quote: null }]),
    );
    const measurement = await run({ answers: { [advert.id]: unsure } });
    const decisive = set.request.conditions.filter(({ kind }) => kind === 'must' || kind === 'exclude');
    expect(measurement.sets[0].review.differences).toMatchObject([{ id: advert.id, got: 'maybe', want: 'no' }]);
    expect(measurement.sets[0].review.differences[0].conditions).toMatchObject(
      decisive.map(({ text }) => ({ text, got: 'unknown', want: null })),
    );
    const line = formatReport(measurement).split('\n').find((one) => one.startsWith(`  ${advert.id} —`))!;
    expect(line).toContain('ИИ «не сказано»');
    expect(line.match(/ждали/g)).toHaveLength(1);
  });

  it('names what the model said of the advert being sought when that decided the verdict', async () => {
    const measurement = await run({ sought: { h01: 'no' } });
    expect(measurement.sets[1].review.differences).toMatchObject([
      { id: 'h01', got: 'no', want: 'fits', sought: 'no', conditions: [] },
    ]);
    expect(formatReport(measurement)).toContain('h01 — вывод «Не подходит», ждали «Подходит»; то ли это: ИИ «нет»');
  });

  // Its line would otherwise read the same whether the model took it for the thing or could not tell.
  it.each([
    ['yes', 'да'],
    ['unknown', 'не сказано'],
  ] as const)('always names what the model said of an advert off the topic that got through: %s', async (sought, word) => {
    const { set, advert } = [...recorded.values()].find((one) => one.place === 0 && !one.advert.relevant)!;
    const unsure = Object.fromEntries(
      set.request.conditions.map(({ key }) => [key, { answer: 'unknown' as const, quote: null }]),
    );
    const measurement = await run({
      answers: { [advert.id]: unsure },
      sought: sought === 'yes' ? {} : { [advert.id]: sought },
    });
    expect(measurement.sets[0].review.differences).toMatchObject([{ id: advert.id, got: 'maybe', sought }]);
    expect(formatReport(measurement)).toContain(`то ли это: ИИ «${word}»`);
  });

  it('does not name it for an advert on the topic when a condition put the verdict off', async () => {
    const { sets } = await run({ answers: { h01: { rent: { answer: 'unknown', quote: null } } } });
    const [difference] = sets[1].review.differences;
    expect(difference).toMatchObject({ id: 'h01', got: 'maybe' });
    expect(difference).not.toHaveProperty('sought');
  });

  it('counts the answers taken back for their quote, though the verdict is right', async () => {
    const { sets } = await run({ answers: { h03: { price: { answer: 'yes', quote: 'Сдаю дворец' } } } });
    expect(sets.map(({ review }) => review.unquoted)).toEqual([0, 1, 0]);
    expect(sets[1].review.differences).toEqual([]);
    const text = formatReport({ sets, calls: [], stop: null, limitMicroUsd: 1, nextMicroUsd: null });
    expect(text.match(/Ответов снято из-за цитаты: \d+/g)).toEqual(['Ответов снято из-за цитаты: 1']);
  });

  it('shows the answer taken back when the verdict is off', async () => {
    const { sets } = await run({ answers: { h01: { commission: { answer: 'yes', quote: 'берём комиссию' } } } });
    expect(sets[1].review.differences).toMatchObject([
      {
        id: 'h01',
        got: 'maybe',
        want: 'fits',
        conditions: [{ text: 'Нужно платить комиссию посреднику', said: 'yes', got: 'unknown', want: 'no', quoteFound: false }],
      },
    ]);
  });

  it('tells of every call as soon as it is over', async () => {
    const steps: Progress[] = [];
    const { calls } = await measure(createFakeAi(knowing()), {
      limitMicroUsd: 100_000_000,
      only: 'sofa',
      onStep: (step) => steps.push(step),
    });
    expect(steps.map(({ step, set, number, total }) => `${step} ${set} ${number}/${total}`)).toEqual([
      'screen sofa 1/1',
      'review sofa 1/3',
      'review sofa 2/3',
      'review sofa 3/3',
    ]);
    expect(steps[3].spentMicroUsd).toBe(calls.reduce((sum, call) => sum + call.costMicroUsd, 0));
  });

  it('asks what the program asks', async () => {
    const ai = createFakeAi(knowing());
    await measure(ai, { limitMicroUsd: 100_000_000 });
    const screens = ai.calls.filter(isScreen);
    expect(screens.map((call) => sent(call).length)).toEqual([20, 20, 2, 19, 12]);
    for (const call of screens) expect(JSON.parse(call.system[1])).toHaveLength(3);
    const reviews = ai.calls.slice(screens.length);
    expect(reviews.some(isScreen)).toBe(false);
    expect(reviews.map((call) => sent(call).length)).toEqual([5, 5, 5, 5, 5, 5, 5, 5, 2, 5, 5, 5, 4, 5, 5, 2]);
    for (const call of ai.calls) {
      expect([...call.system, call.user].join()).not.toContain('Пробный');
      expect(call.context).toBeUndefined();
      expect(JSON.parse(call.user)[0].source).toBe(SOURCE_TITLE);
    }
  });

  it('reviews one set alone but still screens against all three requests', async () => {
    const ai = createFakeAi(knowing());
    const { sets } = await measure(ai, { limitMicroUsd: 100_000_000, only: 'sofa' });
    expect(sets.map(({ name }) => name)).toEqual(['sofa']);
    expect(ai.calls.map((call) => sent(call).length)).toEqual([12, 5, 5, 2]);
    expect(JSON.parse(ai.calls[0].system[1])).toHaveLength(3);
    expect(sets[0].screen.lost).toEqual([]);
  });

  it('stops before the call that could pass the limit', async () => {
    const probe = createFakeAi(knowing());
    const whole = await measure(probe, { limitMicroUsd: 100_000_000 });
    const [first, second] = probe.calls;
    const cost = whole.calls[0].costMicroUsd;
    const limitMicroUsd = cost + reserveMicroUsd(second)! - 1;
    expect(limitMicroUsd).toBeGreaterThanOrEqual(reserveMicroUsd(first)!);

    const ai = createFakeAi(knowing());
    const { stop, calls, sets } = await measure(ai, { limitMicroUsd });
    expect(stop).toBe('limit');
    expect(ai.calls).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(sets[0].screen.done).toBe(20);
    expect(sets[0].review.done).toBe(0);
    expect((await measure(createFakeAi(knowing()), { limitMicroUsd })).nextMicroUsd).toBe(reserveMicroUsd(second));
  });

  it('goes on past an answer that cannot be read and stops when the service turns it away', async () => {
    const answer = knowing();
    const ai = createFakeAi((call, index) => {
      if (index === 1) return { fail: 'badOutput' };
      if (index === 3) return { fail: 'auth' };
      return answer(call);
    });
    const { stop, sets, calls } = await measure(ai, { limitMicroUsd: 100_000_000 });
    expect(stop).toBe('auth');
    expect(ai.calls).toHaveLength(4);
    expect(sets[0].screen.done).toBe(42);
    expect(sets[0].screen.silent).toHaveLength(20);
    expect(sets[1].screen.done).toBe(0);
    // the unreadable answer is paid for, the refused call is not
    expect(calls[1].costMicroUsd).toBeGreaterThan(0);
    expect(calls[3].costMicroUsd).toBe(0);
  });

  it('counts a call of unknown cost as all that was set aside for it', async () => {
    const ai = createFakeAi([{ fail: 'network', spent: 'unknown' }]);
    const { stop, calls } = await measure(ai, { limitMicroUsd: 100_000_000 });
    expect(stop).toBe('network');
    expect(calls[0]).toMatchObject({ costMicroUsd: reserveMicroUsd(ai.calls[0]), usage: null });
    const thrown = createFakeAi([{ data: { adverts: [] }, usage: FAKE_USAGE }, { throw: new Error('boom') }]);
    expect((await measure(thrown, { limitMicroUsd: 100_000_000 })).stop).toBe('failed');
  });
});
