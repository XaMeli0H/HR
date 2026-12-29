import { describe, expect, it } from 'vitest';
import type { SearchContact } from '@/db/schema';
import type { SearchAnswerValue, SearchConditionKind } from '@/db/enums';
import {
  decideVerdict,
  keepPresentContacts,
  quoteIsPresent,
  type RawAnswer,
  type VerdictCondition,
} from './verdict';

const ADVERT = 'Сдаю квартиру в центре.\nЖивотных нельзя. Есть балкон, рядом парк.';

const cond = (id: number, kind: SearchConditionKind): VerdictCondition => ({
  id,
  kind,
  text: `условие ${id}`,
});

const raw = (
  conditionId: number,
  answer: SearchAnswerValue,
  quote: string | null = null,
): RawAnswer => ({ conditionId, answer, quote });

const REAL = 'в центре';
const FAKE = 'с видом на море';

const decide = (conditions: VerdictCondition[], answers: RawAnswer[]) =>
  decideVerdict(conditions, answers, [ADVERT], 'yes');

describe('quoteIsPresent', () => {
  it('finds an exact occurrence', () => {
    expect(quoteIsPresent('Есть балкон', [ADVERT])).toBe(true);
  });

  it('ignores letter case, ё/е, kinds of quotes and dashes, and whitespace', () => {
    expect(quoteIsPresent('ЕСТЬ БАЛКОН', [ADVERT])).toBe(true);
    expect(quoteIsPresent('еще "новый" дом - тут', ['Ещё «новый» дом — тут'])).toBe(true);
    expect(quoteIsPresent('  в   центре.\n\nживотных  ', [ADVERT])).toBe(true);
  });

  it('rejects a quote that is empty, too short or missing', () => {
    expect(quoteIsPresent('в', [ADVERT])).toBe(false);
    expect(quoteIsPresent(' в ', [ADVERT])).toBe(false);
    expect(quoteIsPresent('', [ADVERT])).toBe(false);
    expect(quoteIsPresent('   ', [ADVERT])).toBe(false);
    expect(quoteIsPresent(null, [ADVERT])).toBe(false);
    expect(quoteIsPresent(FAKE, [ADVERT])).toBe(false);
  });

  it('looks in every text', () => {
    expect(quoteIsPresent('балкон', ['Заголовок', ADVERT])).toBe(true);
  });

  const LINES = 'Сдаю квартиру в центре\nЖивотных нельзя\nРядом парк, есть балкон';

  it.each([
    // a short piece inside another word, or punctuation alone
    ['нет', 'Сдаю квартиру в центре, есть интернет. Тел. 069 123 456'],
    ['да', 'Сдаю квартиру в центре'],
    ['da', 'Închiriez apartament, strada Florilor 5'],
    ['nu', 'Apartament la 5 minute de centru'],
    ['ja', 'Zimmer frei ab Januar in Berlin'],
    ['no', 'Flat available now'],
    ['…', 'Сдаю квартиру... подробности'],
    ['!!', 'Сдаю квартиру!! Звоните'],
    // every piece around an ellipsis has to stand in the text
    ['Сдаю квартиру… с видом на море', LINES],
    ['квартиру ... нет', 'Сдаю квартиру, есть интернет'],
    // pieces around an ellipsis stand in the order they were quoted
    ['можно … с животными', 'С животными нельзя. Курить можно.'],
    // a number or a single word cut out of a longer one
    ['500 евро', 'Цена 1500 евро'],
    ['5 лет', 'Опыт 15 лет'],
    ['этаж 1', 'этаж 12'],
    ['можно', 'С животными невозможно'],
    ['курящим', 'Только некурящим'],
    ['в центре... в центре', 'Дом в центре'],
    // «+» and «#» are a part of the word they close
    ['знаю C#', 'Программист, знаю C++'],
  ])('does not find %j in %j', (quote, text) => {
    expect(quoteIsPresent(quote, [text])).toBe(false);
  });

  it.each([
    // short quotes that are words of the advert
    ['CE', 'Водитель, кат. CE, стаж 5 лет'],
    ['WG', 'Zimmer in WG, Haustiere ok'],
    ['2к', 'Сдам 2к кв.'],
    ['500€', 'Цена 500€ в месяц'],
    // punctuation the model added or changed
    ['Животных нельзя', LINES],
    ['«Животных нельзя»', LINES],
    ['"Животных нельзя"', LINES],
    ['Животных нельзя.', LINES],
    ['Животных нельзя…', LINES],
    ['...Животных нельзя', LINES],
    ['- Животных нельзя', LINES],
    ['Сдаю квартиру в центре. Животных нельзя.', LINES],
    ['Сдаю квартиру… Животных нельзя', LINES],
    ['Животных нельз', LINES],
    ['вотных нельзя', LINES],
    // a piece of one character is passed over while another one is left
    ['Животных нельзя… а', LINES],
    ['„Haustiere nicht erlaubt“', 'Zimmer frei, Haustiere nicht erlaubt, WG'],
    ['Fără animale!', 'Apartament 2 camere\nFara animale\nTel 069123456'],
    // invisible characters in the advert
    ['Животных нельзя', 'Сдаю. Животных\u200b нельзя'],
    ['Животных нельзя', 'Сдаю. Живот\u00adных нельзя'],
    ['❗Без животных', '❗\ufe0fБез животных'],
    // a stress mark added or lost in copying
    ['комнату', 'Сдаю ко\u0301мнату'],
    ['ко\u0301мнату', 'Сдаю комнату'],
    ['C#', 'Нужен опыт C#'],
    ['C++', 'Знание C++, Linux'],
    ['5+', 'Опыт 5+ лет'],
    ['кухню', 'Сдаю комнату+кухню'],
    ['Сдаю квартиру… рядом парк… балкон', LINES],
    ['в центре... в центре', 'Дом в центре, офис тоже в центре'],
    ['500 евро', 'Сначала 1500 евро, с марта 500 евро'],
  ])('finds %j in %j', (quote, text) => {
    expect(quoteIsPresent(quote, [text])).toBe(true);
  });

  it('does not take a stress mark for the end of a word', () => {
    expect(quoteIsPresent('да', ['Сдам да\u0301чу'])).toBe(false);
  });

  it('does not put a quote together from two texts', () => {
    const texts = ['Квартира в центре', 'Дом с балконом'];
    expect(quoteIsPresent('в центре … с балконом', texts)).toBe(false);
  });
});

describe('decideVerdict', () => {
  const musts = [cond(1, 'must'), cond(2, 'must')];
  const mustYes = [raw(1, 'yes', REAL), raw(2, 'yes', 'балкон')];

  it('fits when every must is a quoted yes, with the score following the plus part', () => {
    expect(decide(musts, mustYes)).toMatchObject({ verdict: 'fits', score: 85 });

    const withPlus = [...musts, cond(3, 'plus')];
    expect(decide(withPlus, [...mustYes, raw(3, 'yes', 'рядом парк')])).toMatchObject({
      verdict: 'fits',
      score: 100,
    });
    expect(decide(withPlus, [...mustYes, raw(3, 'no')])).toMatchObject({
      verdict: 'fits',
      score: 70,
    });
  });

  it.each([null, FAKE])('turns a yes with quote %s into unknown', (quote) => {
    const result = decide(musts, [raw(1, 'yes', REAL), raw(2, 'yes', quote)]);
    expect(result.verdict).toBe('maybe');
    expect(result.answers[1]).toMatchObject({ answer: 'unknown', quote: null });
  });

  it('rejects on a must answered no only when the advert says so', () => {
    const quoted = decide(musts, [raw(1, 'yes', REAL), raw(2, 'no', 'Животных нельзя')]);
    expect(quoted.verdict).toBe('no');
    expect(quoted.answers[1]).toMatchObject({ answer: 'no', quote: 'Животных нельзя' });

    for (const quote of [null, FAKE]) {
      const bare = decide(musts, [raw(1, 'yes', REAL), raw(2, 'no', quote)]);
      expect(bare.verdict).toBe('maybe');
      expect(bare.answers[1]).toMatchObject({ answer: 'unknown', quote: null });
    }
  });

  it('rejects on a quoted yes to an exclude, and on nothing else from it', () => {
    const conditions = [...musts, cond(3, 'exclude')];
    const verdictFor = (answer: RawAnswer) => decide(conditions, [...mustYes, answer]).verdict;

    expect(verdictFor(raw(3, 'yes', 'Животных нельзя'))).toBe('no');
    expect(verdictFor(raw(3, 'yes'))).toBe('maybe');
    expect(verdictFor(raw(3, 'yes', FAKE))).toBe('maybe');
    expect(verdictFor(raw(3, 'unknown'))).toBe('fits');
    expect(verdictFor(raw(3, 'no'))).toBe('fits');
  });

  it.each([
    { sought: 'yes', verdict: 'fits' },
    { sought: 'unknown', verdict: 'maybe' },
    { sought: 'no', verdict: 'no' },
  ] as const)('gives «$verdict» when every must is met and sought is $sought', ({ sought, verdict }) => {
    expect(decideVerdict(musts, mustYes, [ADVERT], sought)).toMatchObject({ verdict, score: 85 });
  });

  it('rejects on a failed must when it is not known whether this is what is sought', () => {
    const answers = [raw(1, 'yes', REAL), raw(2, 'no', 'Животных нельзя')];
    expect(decideVerdict(musts, answers, [ADVERT], 'unknown').verdict).toBe('no');
  });

  it('marks the doubt only on an exclude answered yes without words in the advert', () => {
    const conditions = [...musts, cond(3, 'exclude')];
    const third = (answer: RawAnswer) => decide(conditions, [...mustYes, answer]).answers[2];

    for (const quote of [null, FAKE]) {
      expect(third(raw(3, 'yes', quote))).toMatchObject({ answer: 'unknown', doubt: true });
    }
    expect(third(raw(3, 'yes', 'Животных нельзя'))).not.toHaveProperty('doubt');
    expect(third(raw(3, 'no'))).not.toHaveProperty('doubt');
    expect(third(raw(3, 'unknown'))).not.toHaveProperty('doubt');
    expect(decide([cond(1, 'minus')], [raw(1, 'yes', FAKE)]).answers[0]).not.toHaveProperty('doubt');
  });

  it('leaves an unproven yes to an exclude unknown, and the score as it was', () => {
    const result = decide([...musts, cond(3, 'exclude')], [...mustYes, raw(3, 'yes', FAKE)]);
    expect(result).toMatchObject({ verdict: 'maybe', score: 85 });
    expect(result.answers[2]).toMatchObject({ answer: 'unknown', quote: null });
  });

  it('still rejects on a must when the yes to an exclude is unproven', () => {
    const conditions = [cond(1, 'must'), cond(2, 'exclude')];
    const answers = [raw(1, 'no', 'Животных нельзя'), raw(2, 'yes', FAKE)];
    expect(decide(conditions, answers).verdict).toBe('no');
  });

  it.each(['plus', 'minus', 'exclude'] as const)('keeps a no to a %s without a quote', (kind) => {
    for (const quote of [null, FAKE]) {
      expect(decide([cond(1, kind)], [raw(1, 'no', quote)]).answers[0]).toMatchObject({
        answer: 'no',
        quote: null,
      });
    }
    expect(decide([cond(1, kind)], [raw(1, 'no', REAL)]).answers[0]).toMatchObject({
      answer: 'no',
      quote: REAL,
    });
  });

  it('does not believe a quote glued together against the order of the advert', () => {
    const must: VerdictCondition = { id: 1, kind: 'must', text: 'Можно с животными' };
    const result = decideVerdict(
      [must],
      [raw(1, 'yes', 'можно … с животными')],
      ['С животными нельзя. Курить можно.'],
      'yes',
    );
    expect(result.verdict).toBe('maybe');
    expect(result.answers[0]).toMatchObject({ answer: 'unknown', quote: null });
  });

  it('never keeps a quote with unknown', () => {
    expect(decide([cond(1, 'must')], [raw(1, 'unknown', REAL)]).answers[0]?.quote).toBeNull();
  });

  it('takes the first answer per condition and ignores strangers', () => {
    const result = decide(
      [cond(1, 'must'), cond(2, 'must')],
      [raw(99, 'no', REAL), raw(1, 'yes', REAL), raw(1, 'no', REAL)],
    );
    expect(result.verdict).toBe('maybe');
    expect(result.answers.map((a) => [a.conditionId, a.answer])).toEqual([
      [1, 'yes'],
      [2, 'unknown'],
    ]);
  });

  it('cannot fit without a must', () => {
    const conditions = [cond(1, 'plus'), cond(2, 'exclude')];
    expect(decide(conditions, [raw(1, 'yes', REAL), raw(2, 'no')]).verdict).toBe('maybe');
    expect(decide(conditions, [raw(1, 'yes', REAL), raw(2, 'yes', REAL)]).verdict).toBe('no');
  });

  it('lowers the score for a minus', () => {
    const conditions = [...musts, cond(3, 'minus')];
    expect(decide(conditions, [...mustYes, raw(3, 'yes', REAL)]).score).toBe(55);
  });

  it('counts the share of musts and leaves excludes out of the score', () => {
    const conditions = [...musts, cond(3, 'plus'), cond(4, 'exclude')];
    const answers = [raw(1, 'yes', REAL), raw(3, 'no'), raw(4, 'yes', REAL)];
    expect(decide(conditions, answers)).toMatchObject({ verdict: 'no', score: 35 });
  });

  it('keeps the score within 0 and 100', () => {
    const low = [cond(1, 'plus'), cond(2, 'minus')];
    expect(decide(low, [raw(1, 'no'), raw(2, 'yes', REAL)]).score).toBe(0);
    const high = [cond(1, 'must'), cond(2, 'plus'), cond(3, 'minus')];
    expect(decide(high, [raw(1, 'yes', REAL), raw(2, 'yes', REAL), raw(3, 'no')]).score).toBe(100);
  });

  it('returns answers in the order of conditions with the original trimmed quote', () => {
    const result = decide(
      [cond(2, 'plus'), cond(1, 'must')],
      [raw(1, 'yes', '  В ЦЕНТРЕ \n'), raw(2, 'no')],
    );
    expect(result.answers).toEqual([
      { conditionId: 2, kind: 'plus', text: 'условие 2', answer: 'no', quote: null },
      { conditionId: 1, kind: 'must', text: 'условие 1', answer: 'yes', quote: 'В ЦЕНТРЕ' },
    ]);
  });

  it('is a maybe when there are no conditions', () => {
    expect(decide([], [raw(1, 'yes', REAL)])).toEqual({
      verdict: 'maybe',
      score: 15,
      answers: [],
    });
  });
});

describe('keepPresentContacts', () => {
  const phone = (value: string): SearchContact => ({ type: 'phone', value });
  const telegram = (value: string): SearchContact => ({ type: 'telegram', value });

  it('matches a phone by its digits', () => {
    const contact = phone('+37369123456');
    expect(keepPresentContacts([contact], 'Звоните: +373 (69) 12-34-56')).toEqual([contact]);
  });

  it.each([
    ['+37369123456', 'Звоните: +373 (69) 12-34-56'],
    ['069123456', 'тел. 069 123 456'],
    ['069123456', '069123456/079654321'],
    ['69123456', '+373 69 123 456'],
    ['069 123 456 (Мария)', 'Тел. 069 123 456 Мария'],
    ['069123456', 'тел. 069\u00a0123\u201345\u200b6'],
  ])('keeps the phone %j written in %j', (value, text) => {
    expect(keepPresentContacts([phone(value)], text)).toEqual([phone(value)]);
  });

  it.each([
    ['+373 69 123 45', 'тел. +373 69 123 456'],
    ['450069123456', '65 м2, 450 евро, 069123456'],
    ['2026450', 'с 01.12.2026, 450 евро'],
    ['+373 69 123 456', 'тел. 069 123 456'],
    ['069 123 45 (Мария)', 'Тел. 069 123 456 Мария'],
  ])('drops the phone %j, not written so in %j', (value, text) => {
    expect(keepPresentContacts([phone(value)], text)).toEqual([]);
  });

  const GROUP = 'https://chat.whatsapp.com/Ab1Cd2Ef3Gh4Ij5Kl6Mn';

  it.each<[SearchContact['type'], string, string]>([
    ['phone', '022 123 456 доб. 105', 'Отдел кадров: 022 123 456 доб. 105, Мария'],
    ['phone', '069 123 456 (с 9 до 18)', 'Тел. 069 123 456 (с 9 до 18)'],
    ['phone', '069 123 456, 079 654 321', 'Тел. 069 123 456, 079 654 321'],
    ['phone', '+7 (903) - 123-45-67', 'Звоните +7 (903) - 123-45-67'],
    ['phone', '79031234567', 'Звоните +7 (903) - 123-45-67'],
    ['phone', '069•123•456', 'Звоните 069•123•456'],
    ['viber', 'Viber 069123456 до 20:00', 'Viber 069123456 до 20:00'],
    ['whatsapp', `${GROUP}7`, `Группа ${GROUP}7`],
    ['email', 'petrov@mail.md', 'почта:petrov@mail.md'],
    ['email', 'petrov@mail.md', '...petrov@mail.md'],
    ['email', 'petrov@mail.md', 'Резюме на почту-petrov@mail.md'],
    ['email', 'petrov@mail.md', 'Почта—petrov@mail.md'],
    ['email', 'petrov@mail.md', 'Без посредников.petrov@mail.md'],
    ['telegram', 'Telegram @ivan_rent', 'WhatsApp+Telegram @ivan_rent'],
    ['phone', '+373 69 123 456, +373 79 654 321', 'Тел. +373 69 123 456, +373 79 654 321'],
    ['link', 'www.rabota.md', 'https://www.rabota.md'],
  ])('keeps the %s %j standing in %j', (type, value, text) => {
    expect(keepPresentContacts([{ type, value }], text)).toEqual([{ type, value }]);
  });

  it.each<[SearchContact['type'], string, string]>([
    ['phone', '022 123 456 доб. 106', 'Отдел кадров: 022 123 456 доб. 105, Мария'],
    ['phone', '069 123 456, 079 654 322', 'Тел. 069 123 456, 079 654 321'],
    ['whatsapp', `${GROUP}8`, `Группа ${GROUP}7`],
    ['email', 'petrov@mail.md', 'почта ivan.petrov@mail.md'],
    ['email', 'petrov@mail.md', 'почта ivan+petrov@mail.md'],
    ['email', 'petrov@mail.md', 'почта ivan-petrov@mail.md'],
    ['email', 'petrov@mail.md', 'почта 7.petrov@mail.md'],
  ])('drops the %s %j, changed or cut out of %j', (type, value, text) => {
    expect(keepPresentContacts([{ type, value }], text)).toEqual([]);
  });

  it('drops an endless chain of digits and keeps the contacts beside it', () => {
    const text = `${'1'.repeat(5000)} тел. 069 123 456`;
    expect(keepPresentContacts([phone('1'.repeat(5900)), phone('069123456')], text)).toEqual([
      phone('069123456'),
    ]);
  });

  it('keeps the contacts beside a value longer than the text', () => {
    const text = 'Тел. 069 123 456';
    expect(
      keepPresentContacts([{ type: 'link', value: 'a'.repeat(40_000) }, phone('069123456')], text),
    ).toEqual([phone('069123456')]);
  });

  it.each(['whatsapp', 'viber'] as const)('compares a %s with words by its digits', (type) => {
    const contact: SearchContact = { type, value: 'WhatsApp +49 176 1234567' };
    expect(keepPresentContacts([contact], 'WhatsApp: +49 176 1234567')).toEqual([contact]);
  });

  it('reads a t.me link as the name it leads to', () => {
    const link = telegram('https://t.me/ivan_rent');
    expect(keepPresentContacts([link], 'пишите @ivan_rent')).toEqual([link]);
    expect(keepPresentContacts([telegram('@ivan_rent')], 'https://t.me/ivan_rent')).toEqual([
      telegram('@ivan_rent'),
    ]);
  });

  it.each([
    ['ivan', 'пишите ivanov'],
    ['@ivan_rent', 'пишите @ivan_rent_md'],
    ['rent_md', 'пишите @ivan_rent_md'],
    ['van@mail.md', 'почта ivan@mail.md'],
    ['ivan@mail.m', 'почта ivan@mail.md'],
  ])('drops %j, only a part of a word in %j', (value, text) => {
    expect(keepPresentContacts([telegram(value)], text)).toEqual([]);
  });

  it('takes the signs of a value literally', () => {
    const link: SearchContact = { type: 'link', value: 'example.md/a?id=(1)+[2]' };
    expect(keepPresentContacts([link], 'см. example.md/a?id=(1)+[2].')).toEqual([link]);
    expect(keepPresentContacts([link], 'см. example.md/a?id=1+2')).toEqual([]);
  });

  it('drops a phone that is not in the text or is too short', () => {
    expect(keepPresentContacts([phone('+37369999999')], 'тел. 069 123 456')).toEqual([]);
    expect(keepPresentContacts([phone('123456')], 'код 123456')).toEqual([]);
  });

  it('ignores a leading @ on either side', () => {
    expect(keepPresentContacts([telegram('@ivan_rent')], 'пишите ivan_rent')).toEqual([
      telegram('@ivan_rent'),
    ]);
    expect(keepPresentContacts([telegram('ivan_rent')], 'пишите @ivan_rent')).toEqual([
      telegram('ivan_rent'),
    ]);
  });

  it('ignores protocol, www and trailing slashes of a link', () => {
    const link: SearchContact = { type: 'link', value: 'https://www.Example.md/flat/' };
    expect(keepPresentContacts([link], 'см. example.md/flat')).toEqual([link]);
  });

  it('ignores the letter case of an e-mail', () => {
    const mail: SearchContact = { type: 'email', value: 'Ivan@Mail.md' };
    expect(keepPresentContacts([mail], 'почта ivan@mail.MD')).toEqual([mail]);
  });

  it('drops empty, missing and too short values', () => {
    expect(
      keepPresentContacts([telegram('   '), telegram('@petr'), telegram('@iv')], 'ivan'),
    ).toEqual([]);
  });

  it('keeps the first of duplicates of the same type', () => {
    const text = 'тел. 069 123 456, @ivan_rent';
    expect(
      keepPresentContacts(
        [
          phone(' 069123456 '),
          phone('069-123-456'),
          telegram('@ivan_rent'),
          telegram('Ivan_Rent'),
          { type: 'other', value: 'ivan_rent' },
        ],
        text,
      ),
    ).toEqual([phone('069123456'), telegram('@ivan_rent'), { type: 'other', value: 'ivan_rent' }]);
  });

  it('keeps no more than ten', () => {
    const names = Array.from({ length: 12 }, (_, i) => telegram(`user_${i + 10}`));
    const text = names.map((c) => c.value).join(' ');
    expect(keepPresentContacts(names, text)).toEqual(names.slice(0, 10));
  });

  it('cuts a long value to 200 characters', () => {
    const long = 'a'.repeat(250);
    expect(keepPresentContacts([telegram(long)], long)).toEqual([telegram('a'.repeat(200))]);
  });
});
