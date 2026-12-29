import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createFakeAi } from '../ai/fake';
import { SEARCH_MODEL } from '../ai/models';
import type { SearchAi } from '../ai/types';
import { measure, type Measurement, type SetResult } from './measure';
import { formatReport } from './report';
import { run, takeAsked } from './run';

const empty = (): SetResult => ({
  name: 'house',
  title: 'Дом',
  adverts: 19,
  screen: { done: 19, lost: [], extra: [], wrong: [], silent: [] },
  review: {
    done: 19,
    silent: [],
    verdicts: { right: 15, total: 16 },
    answers: { right: 90, total: 96 },
    doubtful: { right: 0, total: 0 },
    offTopic: { passed: 0, total: 3 },
    phones: { returned: 0, total: 0, missing: [] },
    unquoted: 0,
    differences: [],
  },
});
const measured = (set: SetResult, more: Partial<Measurement> = {}): Measurement => ({
  sets: [set],
  calls: [],
  stop: null,
  limitMicroUsd: 2_000_000,
  nextMicroUsd: null,
  ...more,
});

describe('formatReport', () => {
  it('writes a line for every difference', () => {
    const set = empty();
    set.screen.lost = [{ id: 'h01', want: 'fits', doubtful: false }];
    set.review.differences = [
      {
        id: 'h04',
        doubtful: true,
        got: 'fits',
        want: 'maybe',
        conditions: [
          { text: 'Шёнефельд или не дальше 15 км от него, и ещё очень длинный хвост', said: 'yes', got: 'yes', want: 'unknown', quote: 'Haus\nin X', quoteFound: true },
          { text: 'С мебелью', said: 'yes', got: 'unknown', want: 'yes', quote: 'дворец', quoteFound: false },
        ],
      },
    ];
    const text = formatReport(measured(set));
    expect(text).toContain('h01 — отсев: потеряно');
    expect(text).toContain('h04 (спорное) — вывод «Подходит», ждали «Уточнить»');
    expect(text).toContain('ИИ «да» («Haus in X»), ждали «не сказано»');
    expect(text).not.toContain('длинный хвост');
    expect(text).toContain('цитаты в тексте нет');
    expect(text).toContain('выводы 15 из 16 (94 %)');
    expect(text).not.toContain('Телефоны');
  });

  it('prints no more than 60 differences and says how many are left', () => {
    const set = empty();
    set.screen.extra = Array.from({ length: 65 }, (_, n) => ({ id: `x${n}`, want: 'no' as const, doubtful: false }));
    const text = formatReport(measured(set));
    expect(text.match(/отсев: лишнее/g)).toHaveLength(60);
    expect(text).toContain('ещё 5');
  });

  it('says why the run stopped and warns of a cache that does not work', () => {
    const call = { step: 'review' as const, set: 'house', costMicroUsd: 10_000, usage: { inputTokens: 1, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 1 } };
    expect(formatReport(measured(empty(), { stop: 'limit' }))).toContain('остановлено по пределу');
    expect(formatReport(measured(empty(), { stop: 'auth' }))).toContain('ключ не принят');
    expect(formatReport(measured(empty(), { calls: [call] }))).not.toContain('Кэш не работает');
    expect(formatReport(measured(empty(), { calls: [call, call] }))).toContain('Кэш не работает');
    const cached = { ...call, usage: { ...call.usage, cacheReadTokens: 500 } };
    expect(formatReport(measured(empty(), { calls: [call, cached] }))).not.toContain('Кэш не работает');
  });

  it('reads a real measurement', async () => {
    const ai = createFakeAi(() => ({ data: { adverts: [] } }));
    const text = formatReport(await measure(ai, { limitMicroUsd: 100_000_000, only: 'sofa' }));
    expect(text).toContain('sofa');
    expect(text).toContain('sofa — отсев: нет ответа: s01, s02,');
    expect(text).toContain('sofa — разбор: нет ответа: s01, s02,');
    expect(text).toContain('Расхождения (2):');
  });

  it('puts every number of a set and of the spending in its own place', () => {
    const notes = (count: number, doubtful = 0) =>
      Array.from({ length: count }, (_, n) => ({ id: `n${n}`, want: 'no' as const, doubtful: n < doubtful }));
    const set: SetResult = {
      name: 'house',
      title: 'Дом',
      adverts: 101,
      screen: {
        done: 97,
        lost: notes(2, 2),
        extra: notes(3, 3),
        wrong: notes(4, 1).map((one) => ({ ...one, others: ['sofa'] })),
        silent: notes(5),
      },
      review: {
        done: 89,
        silent: notes(7),
        verdicts: { right: 15, total: 16 },
        answers: { right: 70, total: 96 },
        doubtful: { right: 10, total: 11 },
        offTopic: { passed: 8, total: 9 },
        phones: { returned: 12, total: 14, missing: ['h02', 'h05'] },
        unquoted: 13,
        differences: [],
      },
    };
    const usage = { inputTokens: 1, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 1 };
    const call = (step: 'screen' | 'review', costMicroUsd: number, cacheReadTokens: number | null) => ({
      step,
      set: 'house',
      costMicroUsd,
      usage: cacheReadTokens === null ? null : { ...usage, cacheReadTokens },
    });
    const calls = [
      call('screen', 10_000, 0),
      call('screen', 20_000, 0),
      call('review', 40_000, 500),
      call('review', 60_000, 700),
      call('review', 5_000, null),
    ];
    const text = formatReport(measured(set, { calls }));
    expect(text.split('\nРасхождения (')[0]).toBe(
      [
        `Пробный набор, модель ${SEARCH_MODEL}`,
        '',
        'house («Дом»), объявлений 101',
        '  Отсев: проверено 97; потеряно 2, лишних 3, не к тому запросу 4, нет ответа 5 (строк о спорных: 6)',
        '  Разбор: проверено 89; выводы 15 из 16 (94 %), ответы на условия 70 из 96 (73 %), нет ответа 7',
        '  Не по теме: второй шаг не отсёк бы 8 из 9',
        '  Спорные (в проценты не входят): выводы совпали 10 из 11',
        '  Телефоны: 12 из 14; не вернулись: h02, h05',
        '  Ответов снято из-за цитаты: 13',
        '',
        'Расход: 0,1350 $ из 2 $, из них до 0,0050 $ — обращения, расход которых неизвестен',
        '  отсев: 0,0300 $, обращений 2',
        '  разбор: 0,1050 $, обращений 3',
        '  из кэша на втором шаге прочитано токенов: 1200',
        '',
      ].join('\n'),
    );
    expect(text).toContain('house — разбор: телефон не вернулся: h02, h05');
  });

  it('says there are no differences only when everything was checked', () => {
    const whole = formatReport(measured(empty()));
    expect(whole).toContain('\nРасхождений нет.');
    expect(whole).not.toContain('расход которых неизвестен');
    expect(whole).not.toContain('снято из-за цитаты');

    const part = formatReport(measured(empty(), { stop: 'limit', nextMicroUsd: 254_900 }));
    expect(part).toContain('по пределу 2 $ (следующее обращение могло стоить до 0,2549 $)');
    expect(part).toContain('Среди проверенного расхождений нет.');
    expect(part).not.toContain('Расхождений нет.');
    const lines = part.split('\n');
    expect(lines.at(-1)).toBe(lines[1]);
    expect(lines.at(-1)).toContain('Прогон не дошёл до конца');

    const set = empty();
    set.screen.done = 0;
    set.review.done = 0;
    const nothing = formatReport(measured(set, { stop: 'auth' }));
    expect(nothing.toLowerCase()).not.toContain('расхождени');
    expect(nothing.split('\n').at(-1)).toContain('Прогон не дошёл до конца');
  });

  it('keeps the differences of the review in sight when nothing could be read', () => {
    const set = empty();
    set.screen.silent = Array.from({ length: 70 }, (_, n) => ({ id: `q${n}`, want: 'no' as const, doubtful: n === 0 }));
    set.review.differences = [{ id: 'h04', doubtful: false, got: 'fits', want: 'maybe', conditions: [] }];
    const text = formatReport(measured(set));
    expect(text).toContain('house — отсев: нет ответа: q0 (спорное), q1,');
    expect(text).toContain('h04 — вывод «Подходит»');
    expect(text).toContain('Расхождения (2):');
  });
});

describe('run', () => {
  const printed = () => {
    const lines: string[] = [];
    const errors: string[] = [];
    return { lines, errors, log: (line: string) => lines.push(line), error: (line: string) => errors.push(line) };
  };
  const silent = () => createFakeAi(() => ({ data: { adverts: [] } }));

  it('asks nothing without a key', async () => {
    const ai = createFakeAi([], { configured: false });
    const out = printed();
    expect(await run([], ai, out)).toBe(1);
    expect(ai.calls).toHaveLength(0);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toContain('ключ');
  });

  it('runs to the end with code 0', async () => {
    const ai = silent();
    const out = printed();
    expect(await run(['--', '--set', 'sofa', '--usd', '5'], ai, out)).toBe(0);
    expect(ai.calls).toHaveLength(4);
    expect(out.lines.join('\n')).toContain('Расход');
  });

  it('ends with code 1 when stopped by the limit, having asked nothing over it', async () => {
    const ai = silent();
    const out = printed();
    expect(await run(['--usd', '0,0001'], ai, out)).toBe(1);
    expect(ai.calls).toHaveLength(0);
    expect(out.lines.join('\n')).toContain('остановлено по пределу');
  });

  it('shows how far it has got after every call', async () => {
    const out = printed();
    await run(['--set', 'sofa'], silent(), out);
    expect(out.errors).toHaveLength(4);
    expect(out.errors[0]).toMatch(/^отсев sofa 1 из 1, потрачено \d+,\d{4} \$$/);
    expect(out.errors[3]).toContain('разбор sofa 3 из 3');
  });

  it('prints what it has when interrupted and asks nothing more', async () => {
    const fake = silent();
    let interrupt = () => {};
    const interrupted = new Promise<void>((resolve) => {
      interrupt = resolve;
    });
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    // The third call hangs until the report is out.
    const ai: SearchAi = {
      configured: true,
      async call(input) {
        if (fake.calls.length === 2) {
          interrupt();
          await held;
        }
        return fake.call(input);
      },
    };
    const out = printed();
    expect(await run(['--set', 'sofa'], ai, out, interrupted)).toBe(1);
    const report = out.lines.join('\n');
    expect(report).toContain('остановка: прогон прерван');
    expect(report).toContain('Разбор: проверено 5;');
    expect(report).toContain('разбор: ');
    expect(report).toContain('обращений 2');
    expect(report).toContain('расход которых неизвестен');
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fake.calls).toHaveLength(3);
  });

  const never = new Promise<void>(() => {});

  it.each([true, false])('does nothing without an order (key: %s)', async (configured) => {
    const ai = createFakeAi(() => ({ data: { adverts: [] } }), { configured });
    const out = printed();
    expect(await run(['--when-asked'], ai, out, never, async () => false)).toBe(0);
    expect(ai.calls).toHaveLength(0);
    expect(out.lines).toEqual(['Не заказано (нет файла data/probe-asked): ничего не запущено и не потрачено.']);
    expect(out.errors).toHaveLength(0);
  });

  it('takes the order once, before the first call, and runs', async () => {
    const ai = silent();
    const out = printed();
    const takenAfterCalls: number[] = [];
    const take = async () => {
      takenAfterCalls.push(ai.calls.length);
      return true;
    };
    expect(await run(['--when-asked', '--set', 'sofa'], ai, out, never, take)).toBe(0);
    expect(takenAfterCalls).toEqual([0]);
    expect(ai.calls).toHaveLength(4);
    expect(out.lines.join('\n')).toContain('Расход');
  });

  it('says there is no key when the run is ordered without one', async () => {
    const ai = createFakeAi([], { configured: false });
    const out = printed();
    expect(await run(['--when-asked'], ai, out, never, async () => true)).toBe(1);
    expect(ai.calls).toHaveLength(0);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toContain('ключ');
  });

  it('does not ask for an order without the parameter or with a wrong one', async () => {
    let asked = 0;
    const take = async () => {
      asked += 1;
      return false;
    };
    expect(await run(['--set', 'sofa'], silent(), printed(), never, take)).toBe(0);
    expect(await run(['--when-asked', '--fast'], silent(), printed(), never, take)).toBe(1);
    expect(asked).toBe(0);
  });

  it('takes an order by removing its file, and only a missing file means no order', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'probe-asked-'));
    try {
      const file = join(dir, 'probe-asked');
      expect(await takeAsked(file)).toBe(false);
      await writeFile(file, '');
      expect(await takeAsked(file)).toBe(true);
      await expect(stat(file)).rejects.toThrow();
      // a directory cannot be unlinked: any such failure must not pass for an order or for none
      await expect(takeAsked(dir)).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.each([[['--usd', 'abc']], [['--usd', '0']], [['--usd']], [['--set', 'cars']], [['--fast']], [['house']]])(
    'turns down %j',
    async (args) => {
      const ai = silent();
      const out = printed();
      expect(await run(args, ai, out)).toBe(1);
      expect(ai.calls).toHaveLength(0);
      expect(out.errors).toHaveLength(1);
    },
  );
});
