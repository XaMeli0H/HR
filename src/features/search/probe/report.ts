import type { SearchAnswerValue, SearchVerdict } from '@/db/enums';
import { SEARCH_MODEL } from '../ai/models';
import { MICRO_PER_USD } from '../const';
import { cutText } from '../text';
import type { ConditionMiss, Measurement, SetResult, Stop, Tally } from './measure';

const LINES_MAX = 60;
const CONDITION_MAX = 40;
const QUOTE_MAX = 60;

const VERDICTS: Record<SearchVerdict, string> = { fits: 'Подходит', maybe: 'Уточнить', no: 'Не подходит' };
const ANSWERS: Record<SearchAnswerValue, string> = { yes: 'да', no: 'нет', unknown: 'не сказано' };

const STOPS: Record<Stop, string> = {
  limit: 'остановлено по пределу',
  unpriced: 'у модели нет цены, ничего не запущено',
  interrupted: 'прогон прерван',
  refusal: 'ИИ отказался отвечать',
  cutOff: 'ответ ИИ оборвался',
  badOutput: 'ответ ИИ не разобран',
  overloaded: 'сервис перегружен',
  rateLimited: 'сервис ограничил частоту обращений',
  spendLimit: 'исчерпан месячный предел счёта у сервиса',
  auth: 'ключ не принят',
  network: 'нет связи с сервисом',
  refused: 'сервис отклонил само обращение',
  failed: 'обращение к сервису не вышло',
};

export const usd = (microUsd: number, places = 4) => `${(microUsd / MICRO_PER_USD).toFixed(places).replace('.', ',')} $`;
const limitUsd = (microUsd: number) => `${String(microUsd / MICRO_PER_USD).replace('.', ',')} $`;
const oneLine = (text: string, max: number) => cutText(text.replace(/\s+/g, ' ').trim(), max, '…');

/** Never 100 % while something is off. */
function share({ right, total }: Tally): string {
  if (total === 0) return `${right} из ${total}`;
  const percent = Math.round((100 * right) / total);
  return `${right} из ${total} (${right < total ? Math.min(99, percent) : percent} %)`;
}

export const STEPS = { screen: 'отсев', review: 'разбор' } as const;

function summary({ name, title, adverts, screen, review }: SetResult): string[] {
  const { offTopic, doubtful, phones } = review;
  const doubted = [...screen.lost, ...screen.extra, ...screen.wrong, ...screen.silent].filter((one) => one.doubtful);
  return [
    '',
    `${name} («${title}»), объявлений ${adverts}`,
    `  Отсев: проверено ${screen.done}; потеряно ${screen.lost.length}, лишних ${screen.extra.length}, ` +
      `не к тому запросу ${screen.wrong.length}, нет ответа ${screen.silent.length}` +
      (doubted.length > 0 ? ` (строк о спорных: ${doubted.length})` : ''),
    `  Разбор: проверено ${review.done}; выводы ${share(review.verdicts)}, ответы на условия ${share(review.answers)}, ` +
      `нет ответа ${review.silent.length}`,
    `  Не по теме: второй шаг не отсёк бы ${offTopic.passed} из ${offTopic.total}`,
    ...(doubtful.total > 0 ? [`  Спорные (в проценты не входят): выводы совпали ${doubtful.right} из ${doubtful.total}`] : []),
    ...(phones.total > 0
      ? [
          `  Телефоны: ${phones.returned} из ${phones.total}` +
            (phones.missing.length > 0 ? `; не вернулись: ${phones.missing.join(', ')}` : ''),
        ]
      : []),
    ...(review.unquoted > 0 ? [`  Ответов снято из-за цитаты: ${review.unquoted}`] : []),
  ];
}

const mark = ({ id, doubtful }: { id: string; doubtful: boolean }) => (doubtful ? `${id} (спорное)` : id);

function missText({ text, said, got, want, quote, quoteFound }: ConditionMiss): string {
  let how = '';
  if (said !== null && said !== got) how = ` (сказал «${ANSWERS[said]}», но цитаты в тексте нет)`;
  else if (quote !== null) how = quoteFound ? ` («${oneLine(quote, QUOTE_MAX)}»)` : ' (цитаты в тексте нет)';
  const expected = want === null ? '' : `, ждали «${ANSWERS[want]}»`;
  return `${oneLine(text, CONDITION_MAX)}: ИИ «${ANSWERS[got]}»${how}${expected}`;
}

/** One line for a whole list, so that unread answers do not crowd the other differences out. */
const listed = (set: string, what: string, ids: string[]) =>
  ids.length > 0 ? [`${set} — ${what}: ${ids.join(', ')}`] : [];

/** The errors of the sets first; the needless reviews, which are no errors, close the list. */
function differences(sets: readonly SetResult[]): string[] {
  const errors = sets.flatMap(({ name, screen, review }) => [
    ...screen.lost.map((one) => `${mark(one)} — отсев: потеряно (свой запрос не назван, ждали «${VERDICTS[one.want]}»)`),
    ...screen.wrong.map((one) => `${mark(one)} — отсев: не к тому запросу (назван ${one.others.join(', ')})`),
    ...listed(name, `${STEPS.screen}: нет ответа`, screen.silent.map(mark)),
    ...listed(name, `${STEPS.review}: нет ответа`, review.silent.map(mark)),
    ...review.differences.map((one) => {
      const verdict =
        one.got === one.want ? [] : [`вывод «${VERDICTS[one.got]}», ждали «${VERDICTS[one.want]}»`];
      const sought = one.sought ? [`то ли это: ИИ «${ANSWERS[one.sought]}»`] : [];
      return `${mark(one)} — ${[...verdict, ...sought, ...one.conditions.map(missText)].join('; ')}`;
    }),
    ...listed(name, `${STEPS.review}: телефон не вернулся`, review.phones.missing),
  ]);
  const extra = sets.flatMap(({ screen }) =>
    screen.extra.map((one) => `${mark(one)} — отсев: лишнее (свой запрос назван, ждали «${VERDICTS[one.want]}»)`),
  );
  return [...errors, ...extra];
}

function spending({ calls, limitMicroUsd }: Measurement): string[] {
  const sum = (list: Measurement['calls']) => list.reduce((total, call) => total + call.costMicroUsd, 0);
  const step = (name: 'screen' | 'review') => calls.filter((call) => call.step === name);
  const reviews = step('review').flatMap(({ set, usage }) => (usage ? [{ set, usage }] : []));
  const cached = reviews.reduce((total, { usage }) => total + usage.cacheReadTokens, 0);
  // Batches of one request follow each other, so from the second one on the cache has to be read.
  const followed = new Set(reviews.map(({ set }) => set)).size < reviews.length;
  const unknown = sum(calls.filter((call) => !call.usage));
  return [
    '',
    `Расход: ${usd(sum(calls))} из ${limitUsd(limitMicroUsd)}` +
      (unknown > 0 ? `, из них до ${usd(unknown)} — обращения, расход которых неизвестен` : ''),
    `  отсев: ${usd(sum(step('screen')))}, обращений ${step('screen').length}`,
    `  разбор: ${usd(sum(step('review')))}, обращений ${step('review').length}`,
    `  из кэша на втором шаге прочитано токенов: ${cached}`,
    ...(followed && cached === 0
      ? ['  Кэш не работает: пачки шли подряд по одному запросу, а из кэша не прочитано ничего.']
      : []),
  ];
}

function incomplete({ stop, limitMicroUsd, nextMicroUsd }: Measurement): string[] {
  if (!stop) return [];
  const next = nextMicroUsd === null ? '' : ` (следующее обращение могло стоить до ${usd(nextMicroUsd)})`;
  const why = stop === 'limit' ? `${STOPS.limit} ${limitUsd(limitMicroUsd)}${next}` : `остановка: ${STOPS[stop]}`;
  return [`Прогон не дошёл до конца — ${why}. Ниже только то, что успели.`];
}

/** «No differences» is said only of what was checked. */
function closing({ sets, stop }: Measurement): string[] {
  const lines = differences(sets);
  if (lines.length > 0) {
    return [
      '',
      `Расхождения (${lines.length}):`,
      ...lines.slice(0, LINES_MAX).map((line) => `  ${line}`),
      ...(lines.length > LINES_MAX ? [`  … и ещё ${lines.length - LINES_MAX}`] : []),
    ];
  }
  if (!sets.some(({ screen, review }) => screen.done + review.done > 0)) return [];
  return ['', stop ? 'Среди проверенного расхождений нет.' : 'Расхождений нет.'];
}

export function formatReport(measurement: Measurement): string {
  const warning = incomplete(measurement);
  return [
    `Пробный набор, модель ${SEARCH_MODEL}`,
    ...warning,
    ...measurement.sets.flatMap(summary),
    ...spending(measurement),
    ...closing(measurement),
    // said again at the bottom, where the reading ends
    ...warning,
  ].join('\n');
}
