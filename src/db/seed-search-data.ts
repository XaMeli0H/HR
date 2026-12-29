/*
 * The adverts of the search demo and what was "found" in them. All of it is invented: no real
 * people, phones, links or firms. `seed-search.ts` turns it into rows.
 */
import type { SearchAnswerValue, SearchConditionKind, SearchConditionOrigin, SearchContactType } from '@/db/enums';
import type { SearchBrief } from '@/db/schema';
import type { SearchRequestKind, SearchRequestState } from '@/features/search/types';

export type RequestKey = 'welders' | 'house' | 'sofa';
export type SourceKey = 'jobs' | 'housing' | 'gifts' | 'pasted';

export type DemoRequest = {
  key: RequestKey;
  kind: SearchRequestKind;
  state: SearchRequestState;
  /** how many days before the load it was created */
  age: number;
  title: string;
  text: string;
  brief: SearchBrief;
  conditions: { key: string; kind: SearchConditionKind; origin: SearchConditionOrigin; text: string }[];
};

export const REQUESTS: DemoRequest[] = [
  {
    key: 'welders',
    kind: 'candidate',
    state: 'active',
    age: 50,
    title: 'Сварщики в Германию',
    text: 'Ищем сварщиков, которые сами хотят работать в Германии. Подойдут и те, за кого пишут родные. Хорошо, если опыт от двух лет. Объявления работодателей и агентств не нужны, тех кто просит деньги вперёд тоже лучше не надо.',
    brief: {
      looking: 'сварщик, который сам ищет работу',
      author: 'тот, кто ищет работу, или его родные',
      geography: 'готов ехать в Германию',
      languages: 'русский, румынский',
      extract: ['опыт', 'паспорт', 'когда готов выехать'],
    },
    conditions: [
      { key: 'seeker', kind: 'must', origin: 'user', text: 'Человек сам ищет работу сварщиком (или ищут для него)' },
      { key: 'germany', kind: 'must', origin: 'ai', text: 'Готов ехать в Германию' },
      { key: 'experience', kind: 'plus', origin: 'ai', text: 'Опыт сварки от двух лет' },
      { key: 'employer', kind: 'exclude', origin: 'ai', text: 'Объявление от работодателя или агентства' },
      { key: 'prepay', kind: 'minus', origin: 'user', text: 'Просит оплату вперёд' },
    ],
  },
  {
    key: 'house',
    kind: 'other',
    state: 'active',
    age: 12,
    title: 'Дом рядом с Шёнефельдом',
    text: 'Нужен дом или квартира для наших рабочих: Шёнефельд или рядом, не дальше получаса. До 1200 евро в месяц. Посредникам не платим. Хорошо бы можно было с собакой.',
    brief: {
      looking: 'дом или квартира в аренду',
      author: 'тот, кто сдаёт',
      geography: 'Шёнефельд и окрестности',
      languages: 'русский, румынский, немецкий',
      extract: ['цена', 'район', 'сколько комнат'],
    },
    conditions: [
      { key: 'rent', kind: 'must', origin: 'ai', text: 'Сдаётся дом или квартира' },
      { key: 'place', kind: 'must', origin: 'user', text: 'Шёнефельд или не дальше получаса от него' },
      { key: 'price', kind: 'must', origin: 'user', text: 'До 1200 € в месяц' },
      { key: 'agent', kind: 'exclude', origin: 'ai', text: 'Посредник' },
      { key: 'pets', kind: 'plus', origin: 'user', text: 'Можно с животными' },
    ],
  },
  {
    key: 'sofa',
    kind: 'other',
    state: 'paused',
    age: 25,
    title: 'Диван в Берлине бесплатно',
    text: 'Ищу диван или диван-кровать в Берлине, бесплатно. Хорошо бы помогли вынести или привезли.',
    brief: {
      looking: 'диван или диван-кровать даром',
      author: 'тот, кто отдаёт',
      geography: 'Берлин',
      languages: 'русский, немецкий',
      extract: ['район', 'доставка'],
    },
    conditions: [
      { key: 'sofa', kind: 'must', origin: 'ai', text: 'Отдают диван или диван-кровать' },
      { key: 'free', kind: 'must', origin: 'ai', text: 'Бесплатно' },
      { key: 'berlin', kind: 'must', origin: 'user', text: 'Берлин' },
      { key: 'help', kind: 'plus', origin: 'ai', text: 'Помогут вынести или привезти' },
    ],
  },
];

export const SOURCES: { key: SourceKey; title: string; url: string | null }[] = [
  { key: 'jobs', title: 'Работа в Европе | чат', url: 'https://example.com/rabota-v-evrope' },
  { key: 'housing', title: 'Жильё: Берлин и пригороды', url: 'https://example.com/zhilye-berlin' },
  { key: 'gifts', title: 'Отдам даром, Берлин', url: null },
  { key: 'pasted', title: '', url: null },
];

/**
 * When an advert came in: so many working days back from the last one, or a weekday of the
 * calendar week so many weeks before the current one, as the weekly totals count them.
 */
export type Slot = { back: number } | { week: number; day: number };

/** What was said about a condition: the answer and the advert's own words for it. */
export type Said = [SearchAnswerValue, string?];

export type DemoReview = {
  request: RequestKey;
  answers: Record<string, Said>;
  explanation: string;
  toClarify?: string;
  /** values are the advert's own words */
  facts?: Record<string, string>;
  contacts?: [SearchContactType, string][];
  rating?: 'good' | 'bad';
  reason?: string;
  hidden?: boolean;
  /** the quick screen dropped it and a person took it back */
  manual?: boolean;
};

export type DemoAdvert = {
  source: SourceKey;
  author?: string;
  at: Slot;
  text: string;
  /** none: the quick screen dropped it */
  review?: DemoReview;
  /** the same text came again, from this source */
  repeatedIn?: SourceKey;
};

/* Numbers nobody can have: none in Moldova begins with a zero, and Germany keeps 030 23125 for films. */
const moldovan = (tail: string) => `+373 00 00${tail.slice(0, 1)} ${tail.slice(1)}`;
const berlin = (tail: string) => `+49 30 23125 ${tail}`;
const phone = (number: string): [SearchContactType, string][] => [['phone', number]];

/* New findings, nobody has rated them yet; the last one is weak and put away. */
const FRESH: DemoAdvert[] = [
  {
    source: 'jobs',
    author: 'Марина',
    at: { back: 0 },
    repeatedIn: 'pasted',
    text: `Девочки всем привет, может у кого муж там работает и подскажет.. моему нужна работа сварщиком в Германии, дома совсем глухо. Варит 12 лет, трубы в основном. Биометрический паспорт есть, непьющий. ${moldovan('2001')}`,
    review: {
      request: 'welders',
      answers: {
        seeker: ['yes', 'моему нужна работа сварщиком'],
        germany: ['yes', 'работа сварщиком в Германии'],
        experience: ['yes', 'Варит 12 лет'],
        employer: ['no', 'моему нужна работа'],
        prepay: ['unknown'],
      },
      explanation: 'Жена ищет мужу работу сварщиком в Германии: варит 12 лет, в основном трубы.',
      facts: { опыт: '12 лет', паспорт: 'Биометрический паспорт есть' },
      contacts: phone(moldovan('2001')),
    },
  },
  {
    source: 'jobs',
    author: 'Vitalie',
    at: { back: 0 },
    text: `Salut la toti, caut lucru pe svarca in Germania, staj 11 ani, poluavtomat, argon, tot ce trebu. Pasport romin este. Pot pleca de luni. Sunati ${moldovan('2002')}`,
    review: {
      request: 'welders',
      answers: {
        seeker: ['yes', 'caut lucru pe svarca'],
        germany: ['yes', 'in Germania'],
        experience: ['yes', 'staj 11 ani'],
        employer: ['no', 'caut lucru'],
        prepay: ['unknown'],
      },
      explanation: 'Сам ищет работу сварщиком в Германии, стаж 11 лет, выехать готов с понедельника.',
      facts: { опыт: '11 ani', паспорт: 'Pasport romin este', 'когда готов выехать': 'de luni' },
      contacts: phone(moldovan('2002')),
    },
  },
  {
    source: 'pasted',
    at: { back: 1 },
    text: `Здравствуйте, только закончил училище на сварщика, опыта работы нет но варить умею. Ищу место сварщика в Германии, согласен и на маленькую ставку для начала. Загран до 2032 года. ${moldovan('2003')}`,
    review: {
      request: 'welders',
      answers: {
        seeker: ['yes', 'Ищу место сварщика'],
        germany: ['yes', 'место сварщика в Германии'],
        experience: ['no', 'опыта работы нет'],
        employer: ['no', 'Ищу место сварщика'],
        prepay: ['unknown'],
      },
      explanation: 'Хочет в Германию и пишет сам, но это выпускник без опыта работы.',
      facts: { опыт: 'опыта работы нет', паспорт: 'Загран до 2032 года' },
      contacts: phone(moldovan('2003')),
    },
  },
  {
    source: 'jobs',
    at: { back: 1 },
    text: `СВАРЩИК ИЩЕТ РАБОТУ!!! СТАЖ 16 ЛЕТ, ТИГ МИГ МАГ, НЕРЖАВЕЙКА, АЛЮМИНИЙ. ОФИЦИАЛЬНО И НА ДОЛГО. КТО КИДАЕТ НЕ ЗВОНИТЕ ${moldovan('2004')}`,
    review: {
      request: 'welders',
      answers: {
        seeker: ['yes', 'СВАРЩИК ИЩЕТ РАБОТУ'],
        germany: ['unknown'],
        experience: ['yes', 'СТАЖ 16 ЛЕТ'],
        employer: ['no', 'СВАРЩИК ИЩЕТ РАБОТУ'],
        prepay: ['unknown'],
      },
      explanation: 'Опытный сварщик ищет официальную работу надолго, но страну не называет.',
      toClarify: 'Готов ли ехать именно в Германию и есть ли паспорт ЕС.',
      facts: { опыт: '16 ЛЕТ' },
      contacts: phone(moldovan('2004')),
    },
  },
  {
    source: 'jobs',
    author: 'Наталья',
    at: { back: 2 },
    text: `Ищу работу сварщику в Германии, парень толковый, 6 лет стажа, паспорт ЕС, не пьёт. Есть ещё ребята под любую задачу, пишите ${moldovan('2005')}`,
    review: {
      request: 'welders',
      answers: {
        seeker: ['yes', 'Ищу работу сварщику'],
        germany: ['yes', 'в Германии'],
        experience: ['yes', '6 лет стажа'],
        // A suspicion: no words prove it, so a person is asked to look.
        employer: ['yes'],
        prepay: ['unknown'],
      },
      explanation: 'Пишут за сварщика с опытом, но «есть ещё ребята» похоже на посредника, хотя прямо это не сказано.',
      toClarify: 'Кем приходится этому человеку и берёт ли комиссию.',
      facts: { опыт: '6 лет стажа', паспорт: 'паспорт ЕС' },
      contacts: phone(moldovan('2005')),
    },
  },
  {
    source: 'housing',
    author: 'Андрей',
    at: { back: 0 },
    text: `Сдаю квартиру в Шёнефельде, 3 комнаты, мебель есть. 1150 евро в месяц всё включено. С животными можно. Я хозяин ${berlin('006')}`,
    review: {
      request: 'house',
      answers: {
        rent: ['yes', 'Сдаю квартиру'],
        place: ['yes', 'в Шёнефельде'],
        price: ['yes', '1150 евро в месяц'],
        agent: ['no', 'Я хозяин'],
        pets: ['yes', 'С животными можно'],
      },
      explanation: 'Хозяин сдаёт квартиру прямо в Шёнефельде, цена в пределах, с собакой можно.',
      facts: { цена: '1150 евро в месяц', район: 'в Шёнефельде', 'сколько комнат': '3 комнаты' },
      contacts: phone(berlin('006')),
    },
  },
  {
    source: 'housing',
    at: { back: 1 },
    text: `Dau in chirie apartament in Waltersdorf, linga Schönefeld, 2 dormitoare, mobilat, 980 euro pe luna cu utilitati. Fara agentie. ${berlin('007')}`,
    review: {
      request: 'house',
      answers: {
        rent: ['yes', 'Dau in chirie apartament'],
        place: ['yes', 'Waltersdorf, linga Schönefeld'],
        price: ['yes', '980 euro pe luna'],
        agent: ['no', 'Fara agentie'],
        pets: ['unknown'],
      },
      explanation: 'Квартира в Вальтерсдорфе рядом с Шёнефельдом, без агентства и заметно дешевле предела.',
      facts: { цена: '980 euro pe luna', район: 'Waltersdorf', 'сколько комнат': '2 dormitoare' },
      contacts: phone(berlin('007')),
    },
  },
  {
    source: 'housing',
    author: 'Оксана',
    at: { back: 2 },
    text: `сдам пол дома под берлином, 2 комнаты и кухня, 1100 в месяц. заезд хоть завтра, пишите или звоните ${berlin('008')}`,
    review: {
      request: 'house',
      answers: {
        rent: ['yes', 'сдам пол дома'],
        place: ['unknown'],
        price: ['yes', '1100 в месяц'],
        agent: ['unknown'],
        pets: ['unknown'],
      },
      explanation: 'Цена подходит, но сказано только «под Берлином», с какой стороны неизвестно.',
      toClarify: 'В каком посёлке дом и сколько ехать до Шёнефельда.',
      facts: { цена: '1100 в месяц', район: 'под берлином', 'сколько комнат': '2 комнаты' },
      contacts: phone(berlin('008')),
    },
  },
  {
    source: 'jobs',
    at: { back: 3 },
    text: `Студент, учусь на сварщика. Ищу в Германии подработку сварщиком на выходные, варил пока только на практике ${moldovan('2010')}`,
    review: {
      request: 'welders',
      answers: {
        seeker: ['yes', 'Ищу в Германии подработку сварщиком'],
        germany: ['yes', 'в Германии'],
        experience: ['no', 'варил пока только на практике'],
        employer: ['no', 'Ищу в Германии подработку'],
        prepay: ['unknown'],
      },
      explanation: 'Студент ищет в Германии подработку сварщиком только на выходные, варил лишь на практике.',
      facts: { опыт: 'только на практике' },
      contacts: phone(moldovan('2010')),
      hidden: true,
    },
  },
];

type RatedWelder = Omit<DemoReview, 'request' | 'answers' | 'contacts'> & {
  at: Slot;
  /** the last digits of the phone */
  tail: string;
  text: string;
  /** a condition left out is one the advert says nothing about */
  answers: { seeker: Said; germany?: Said; experience?: Said; employer: Said; prepay?: Said };
};

/* A welder's advert that a person has rated. */
function welder({ at, tail, text, answers, ...review }: RatedWelder): DemoAdvert {
  return {
    source: 'jobs',
    at,
    text: `${text} ${moldovan(tail)}`,
    review: {
      request: 'welders',
      answers: {
        seeker: answers.seeker,
        germany: answers.germany ?? ['unknown'],
        experience: answers.experience ?? ['unknown'],
        employer: answers.employer,
        prepay: answers.prepay ?? ['unknown'],
      },
      contacts: phone(moldovan(tail)),
      ...review,
    },
  };
}

/*
 * What people have rated. With the house and the sofa below, they took of those offered as
 * fitting, week by week: 1 of 3, 2 of 5, 3 of 6, 4 of 6, 5 of 7, 6 of 7, and both of this week.
 * The demo is there to show this growth: a card added or moved has to keep it.
 */
const RATED_WELDERS: DemoAdvert[] = [
  welder({
    at: { week: 6, day: 0 },
    tail: '2101',
    text: 'ищу подработку сворщиком в германии на месяц пока отпуск, стаж 6 лет ,биометрика есть.',
    answers: {
      seeker: ['yes', 'ищу подработку сворщиком'],
      germany: ['yes', 'в германии'],
      experience: ['yes', 'стаж 6 лет'],
      employer: ['no', 'ищу подработку'],
    },
    explanation: 'Сварщик с опытом, но ищет работу только на месяц, пока в отпуске.',
    facts: { опыт: '6 лет', паспорт: 'биометрика есть' },
    rating: 'bad',
    reason: 'Только на месяц, нам нужны надолго',
  }),
  welder({
    at: { week: 6, day: 2 },
    tail: '2102',
    text: 'Народ, сварщик я, варил ворота и заборы год где-то. Может есть что по работе? хоть куда',
    answers: {
      seeker: ['yes', 'сварщик я … Может есть что по работе'],
      germany: ['yes', 'хоть куда'],
      experience: ['no', 'год где-то'],
      employer: ['no', 'сварщик я'],
    },
    explanation: 'Сварщик согласен ехать хоть куда, но варил только ворота и заборы, около года.',
    facts: { опыт: 'год где-то' },
    rating: 'bad',
    reason: 'Опыт только по заборам, а на объекты нужны трубы и конструкции',
  }),
  welder({
    at: { week: 6, day: 4 },
    tail: '2116',
    text: 'Buna ziua, am nevoie de работа, sunt сварщик, опыт 4 года, паспорт romanesc. Germania e ok',
    answers: {
      seeker: ['yes', 'am nevoie de работа, sunt сварщик'],
      germany: ['yes', 'Germania e ok'],
      experience: ['yes', 'опыт 4 года'],
      employer: ['no', 'am nevoie de работа'],
    },
    explanation: 'Сварщик с четырьмя годами опыта и румынским паспортом, в Германию согласен, пишет на двух языках сразу.',
    facts: { опыт: '4 года', паспорт: 'паспорт romanesc' },
    rating: 'good',
  }),
  welder({
    at: { week: 5, day: 0 },
    tail: '2103',
    text: 'Ищу работу сварщиком, любая страна, главное чтоб платили каждую неделю.',
    answers: {
      seeker: ['yes', 'Ищу работу сварщиком'],
      germany: ['yes', 'любая страна'],
      employer: ['no', 'Ищу работу'],
    },
    explanation: 'Ищет работу сварщиком в любой стране, про опыт не пишет, просит платить каждую неделю.',
    rating: 'bad',
    reason: 'Хочет оплату каждую неделю',
  }),
  welder({
    at: { week: 5, day: 1 },
    tail: '2104',
    text: 'Bună ziua! Caut loc de muncă ca sudor în Germania. Am 10 ani de experiență, MIG/MAG și electrod, citesc desen tehnic. Pașaport românesc.',
    answers: {
      seeker: ['yes', 'Caut loc de muncă ca sudor'],
      germany: ['yes', 'în Germania'],
      experience: ['yes', '10 ani de experiență'],
      employer: ['no', 'Caut loc de muncă'],
    },
    explanation: 'Сам ищет работу в Германии, 10 лет опыта и румынский паспорт.',
    facts: { опыт: '10 ani', паспорт: 'Pașaport românesc' },
    rating: 'good',
  }),
  welder({
    at: { week: 5, day: 2 },
    tail: '2117',
    text: 'Отработал три года сварщиком в Германии, контракт кончился, вернулся домой. Снова ищу работу по специальности, хочу опять туда.',
    answers: {
      seeker: ['yes', 'Отработал три года сварщиком … Снова ищу работу по специальности'],
      germany: ['yes', 'в Германии … хочу опять туда'],
      experience: ['yes', 'Отработал три года сварщиком'],
      employer: ['no', 'ищу работу по специальности'],
    },
    explanation: 'Три года варил в Германии, контракт кончился, и он хочет туда же по специальности.',
    facts: { опыт: 'три года сварщиком' },
    rating: 'good',
  }),
  welder({
    at: { week: 5, day: 3 },
    tail: '2105',
    text: 'нужна работа сварщиком в Германии, опыт 3 года. выезд месяца через три, не раньше',
    answers: {
      seeker: ['yes', 'нужна работа сварщиком'],
      germany: ['yes', 'в Германии'],
      experience: ['yes', 'опыт 3 года'],
      employer: ['no', 'нужна работа'],
    },
    explanation: 'Сварщик с тремя годами опыта ищет работу в Германии, но выехать может только месяца через три.',
    facts: { опыт: '3 года', 'когда готов выехать': 'месяца через три' },
    rating: 'bad',
    reason: 'Слишком поздно может выехать',
  }),
  welder({
    at: { week: 5, day: 4 },
    tail: '2118',
    text: 'Сварщик, 8 лет стажа, ищу работу в Германии. Паспорта ЕС нет, визы тоже, надеюсь фирма поможет с бумагами',
    answers: {
      seeker: ['yes', 'Сварщик, 8 лет стажа, ищу работу'],
      germany: ['yes', 'в Германии'],
      experience: ['yes', '8 лет стажа'],
      employer: ['no', 'ищу работу'],
    },
    explanation: 'Опытный сварщик просится в Германию, но без паспорта ЕС и визы.',
    facts: { опыт: '8 лет стажа', паспорт: 'Паспорта ЕС нет' },
    rating: 'bad',
    reason: 'Без паспорта ЕС не берём, визы мы не делаем',
  }),
  welder({
    at: { week: 4, day: 0 },
    tail: '2119',
    text: 'salut, caut de lucru sudor in germania, sudez de 6 ani semiautomat si argon, pasaport romanesc am. fara agentii va rog',
    answers: {
      seeker: ['yes', 'caut de lucru sudor'],
      germany: ['yes', 'in germania'],
      experience: ['yes', 'sudez de 6 ani'],
      employer: ['no', 'caut de lucru'],
    },
    explanation: 'Сам ищет работу сварщиком в Германии, варит 6 лет, с агентствами дела иметь не хочет.',
    facts: { опыт: '6 ani', паспорт: 'pasaport romanesc' },
    rating: 'good',
  }),
  welder({
    at: { week: 4, day: 1 },
    tail: '2106',
    text: 'Сварщик 5 разряда ищет работу в Германии. Аргон, полуавтомат, ручная. Стаж 20 лет, непьющий',
    answers: {
      seeker: ['yes', 'Сварщик 5 разряда ищет работу'],
      germany: ['yes', 'в Германии'],
      experience: ['yes', 'Стаж 20 лет'],
      employer: ['no', 'ищет работу'],
    },
    explanation: 'Очень опытный сварщик, сразу называет Германию.',
    facts: { опыт: '20 лет' },
    rating: 'good',
  }),
  welder({
    at: { week: 4, day: 2 },
    tail: '2121',
    text: 'Стаж 12 лет, полуавтомат, ищу место сварщика в Германии. Но еду только с женой и двумя детьми, нужна отдельная квартира',
    answers: {
      seeker: ['yes', 'ищу место сварщика'],
      germany: ['yes', 'в Германии'],
      experience: ['yes', 'Стаж 12 лет'],
      employer: ['no', 'ищу место сварщика'],
    },
    explanation: 'Сварщик с большим стажем, но поедет только с семьёй и в отдельную квартиру.',
    facts: { опыт: '12 лет' },
    rating: 'bad',
    reason: 'Семью с детьми нам селить некуда, у нас живут по двое в комнате',
  }),
  welder({
    at: { week: 4, day: 3 },
    tail: '2120',
    text: 'Муж сварщик, 9 лет варил в депо, щас сократили. Ищем ему место в Германии, лучше с жильём. Звонить мне, он трубку не берёт',
    answers: {
      seeker: ['yes', 'Муж сварщик … Ищем ему место'],
      germany: ['yes', 'место в Германии'],
      experience: ['yes', '9 лет варил'],
      employer: ['no', 'Ищем ему место'],
    },
    explanation: 'Жена ищет место мужу: девять лет варил в депо, попал под сокращение, согласны на Германию.',
    facts: { опыт: '9 лет варил в депо' },
    rating: 'good',
  }),
  welder({
    at: { week: 4, day: 3 },
    tail: '2107',
    text: 'Caut de lucru ca sudor, 2 ani la santier. Germania sau Olanda, dar cazare obligatoriu de la firma si avans la drum.',
    answers: {
      seeker: ['yes', 'Caut de lucru ca sudor'],
      germany: ['yes', 'Germania sau Olanda'],
      experience: ['yes', '2 ani la santier'],
      employer: ['no', 'Caut de lucru'],
      prepay: ['yes', 'avans la drum'],
    },
    explanation: 'Сварщик готов в Германию или Голландию, но просит жильё от фирмы и аванс на дорогу.',
    facts: { опыт: '2 ani' },
    rating: 'bad',
    reason: 'Сразу просит аванс',
  }),
  welder({
    at: { week: 4, day: 4 },
    tail: '2122',
    text: 'Caut lucru ca sudor in Germania, am 3 ani la garduri si porti. Mai putin de 25 euro pe ora nu ma intereseaza',
    answers: {
      seeker: ['yes', 'Caut lucru ca sudor'],
      germany: ['yes', 'in Germania'],
      experience: ['yes', 'am 3 ani la garduri si porti'],
      employer: ['no', 'Caut lucru'],
    },
    explanation: 'Ищет работу сварщиком в Германии, три года варил заборы и ворота, меньше 25 евро в час не согласен.',
    facts: { опыт: '3 ani' },
    rating: 'bad',
    reason: 'Просит 25 евро в час, столько не платим',
  }),
  welder({
    at: { week: 3, day: 0 },
    tail: '2123',
    text: 'Ищу работу: аргон и полуавтомат, пищевая нержавейка, молокозаводы, пивоварни. Сварщик, 13 лет этим занимаюсь. Германия, земля не важна',
    answers: {
      seeker: ['yes', 'Ищу работу … Сварщик'],
      germany: ['yes', 'Германия, земля не важна'],
      experience: ['yes', '13 лет этим занимаюсь'],
      employer: ['no', 'Ищу работу'],
    },
    explanation: 'Редкий опыт: 13 лет варит пищевую нержавейку, готов в любую землю Германии.',
    facts: { опыт: '13 лет' },
    rating: 'good',
  }),
  welder({
    at: { week: 3, day: 1 },
    tail: '2115',
    text: 'Варю полуавтоматом 4 года, ищу работу. Германия интересует но только вахтой по 2 недели',
    answers: {
      seeker: ['yes', 'Варю полуавтоматом 4 года, ищу работу'],
      germany: ['yes', 'Германия интересует'],
      experience: ['yes', 'Варю полуавтоматом 4 года'],
      employer: ['no', 'ищу работу'],
    },
    explanation: 'Опыт подходит и Германия интересует, но хочет только короткие вахты по две недели.',
    facts: { опыт: '4 года' },
    rating: 'bad',
    reason: 'Вахта по две недели нам не подходит',
  }),
  welder({
    at: { week: 3, day: 2 },
    tail: '2108',
    text: 'Всем доброго вечера. Давно читаю, первый раз пишу. Мне 44 года, живу под Бельцами. Раньше работал на заводе, потом завод закрыли. Спина здоровая, руки на месте. По специальности сварщик, шестнадцать лет варю, ищу работу по ней в Германии, паспорт румынский получил в прошлом году. Григорий',
    answers: {
      seeker: ['yes', 'По специальности сварщик … ищу работу по ней'],
      germany: ['yes', 'в Германии'],
      experience: ['yes', 'шестнадцать лет варю'],
      employer: ['no', 'ищу работу'],
    },
    explanation: 'Длинный рассказ о себе, а главное в конце: сварщик с 16 годами опыта, нужна Германия.',
    facts: { опыт: 'шестнадцать лет', паспорт: 'паспорт румынский' },
    rating: 'good',
  }),
  welder({
    at: { week: 3, day: 3 },
    tail: '2124',
    text: 'Buna seara. Sunt sudor cu certificat, electrod si semiautomat, lucrez la Balti dar salariul e mic. Caut ceva in Germania macar pe un an, experienta 5 ani',
    answers: {
      seeker: ['yes', 'Sunt sudor cu certificat … Caut ceva in Germania'],
      germany: ['yes', 'Caut ceva in Germania'],
      experience: ['yes', 'experienta 5 ani'],
      employer: ['no', 'Caut ceva'],
    },
    explanation: 'Сварщик с сертификатом работает в Бельцах за маленькую зарплату и хочет в Германию хотя бы на год.',
    facts: { опыт: '5 ani' },
    rating: 'good',
  }),
  welder({
    at: { week: 3, day: 3 },
    tail: '2009',
    text: 'Сварщик ищет работу. варю с 2015 года, электрод полуавтомат, чертежи читаю. Германия / Австрия. паспорт ес. Посредникам просьба не писать',
    answers: {
      seeker: ['yes', 'Сварщик ищет работу'],
      germany: ['yes', 'Германия / Австрия'],
      experience: ['yes', 'варю с 2015 года'],
      employer: ['no', 'Сварщик ищет работу'],
    },
    explanation: 'Варит с 2015 года, читает чертежи, ищет работу в Германии или Австрии.',
    facts: { опыт: 'с 2015 года', паспорт: 'паспорт ес' },
    rating: 'good',
  }),
  welder({
    at: { week: 3, day: 4 },
    tail: '2125',
    text: 'Сварщик, 4 года, полуавтомат. Ищу работу в Гамбурге и только там, жить буду у сестры',
    answers: {
      seeker: ['yes', 'Сварщик … Ищу работу'],
      germany: ['yes', 'в Гамбурге'],
      experience: ['yes', 'Сварщик, 4 года'],
      employer: ['no', 'Ищу работу'],
    },
    explanation: 'Сварщик с четырьмя годами опыта ищет работу в Гамбурге и больше нигде.',
    facts: { опыт: '4 года' },
    rating: 'bad',
    reason: 'Только Гамбург, а у нас объекты под Берлином',
  }),
  welder({
    at: { week: 2, day: 0 },
    tail: '2109',
    text: 'Privet vsem. Ishu rabotu svarshikom v Germanii, opit 5 let, poluavtomat + elektrod. Pasport rumynskiy est. Dima',
    answers: {
      seeker: ['yes', 'Ishu rabotu svarshikom'],
      germany: ['yes', 'v Germanii'],
      experience: ['yes', 'opit 5 let'],
      employer: ['no', 'Ishu rabotu'],
    },
    explanation: 'Ищет работу сварщиком в Германии, опыт 5 лет, пишет по-русски латиницей.',
    facts: { опыт: '5 let', паспорт: 'Pasport rumynskiy est' },
    rating: 'good',
  }),
  welder({
    at: { week: 2, day: 1 },
    tail: '2126',
    text: 'сварщик-монтажник, фермы, лестницы, навесы. 8 лет. нужна работа в германии, жилье не надо, там брат живет',
    answers: {
      seeker: ['yes', 'сварщик-монтажник … нужна работа'],
      germany: ['yes', 'работа в германии'],
      experience: ['yes', 'сварщик-монтажник … 8 лет'],
      employer: ['no', 'нужна работа'],
    },
    explanation: 'Сварщик-монтажник с восемью годами опыта хочет в Германию, и жильё ему не нужно.',
    facts: { опыт: '8 лет' },
    rating: 'good',
  }),
  welder({
    at: { week: 2, day: 1 },
    tail: '2128',
    text: 'Ищу работу в Германии. Сварщик, 10 лет, ручная дуговая, только электрод, полуавтоматом не варил',
    answers: {
      seeker: ['yes', 'Ищу работу … Сварщик'],
      germany: ['yes', 'работу в Германии'],
      experience: ['yes', 'Сварщик, 10 лет'],
      employer: ['no', 'Ищу работу'],
    },
    explanation: 'Сварщик с десятью годами опыта ищет работу в Германии, но варил только электродом.',
    facts: { опыт: '10 лет' },
    rating: 'bad',
    reason: 'Нужен полуавтомат, а он варит только электродом',
  }),
  welder({
    at: { week: 2, day: 3 },
    tail: '2110',
    text: 'Добрый день. Ищем работу вдвоем, я и кум. Я сварщик, 5 лет полуавтомат, он на стройке работал. Германия, можно и в разные города.',
    answers: {
      seeker: ['yes', 'Ищем работу вдвоем … Я сварщик'],
      germany: ['yes', 'Германия'],
      experience: ['yes', '5 лет полуавтомат'],
      employer: ['no', 'Ищем работу вдвоем'],
    },
    explanation: 'Двое ищут работу в Германии, согласны и на разные города, но сварщик из них один, с пятью годами опыта.',
    facts: { опыт: '5 лет' },
    rating: 'good',
  }),
  welder({
    at: { week: 2, day: 4 },
    tail: '2127',
    text: 'Caut de lucru, sudor pe tevi, 10 ani la gaz. Germania, contract oficial. Avans nu cer',
    answers: {
      seeker: ['yes', 'Caut de lucru, sudor pe tevi'],
      germany: ['yes', 'Germania, contract oficial'],
      experience: ['yes', '10 ani la gaz'],
      employer: ['no', 'Caut de lucru'],
      prepay: ['no', 'Avans nu cer'],
    },
    explanation: 'Десять лет варил газовые трубы, хочет в Германию официально и аванса не просит.',
    facts: { опыт: '10 ani la gaz' },
    rating: 'good',
  }),
  welder({
    at: { week: 1, day: 0 },
    tail: '2129',
    text: 'Всем привет, кому нужен сварщик? Полуавтомат и аргон, 15 лет, из них 3 года в Польше. Хочу в Германию, выехать могу хоть завтра',
    answers: {
      seeker: ['yes', 'кому нужен сварщик'],
      germany: ['yes', 'Хочу в Германию'],
      experience: ['yes', 'Полуавтомат и аргон, 15 лет'],
      employer: ['no', 'Хочу в Германию, выехать могу'],
    },
    explanation: 'Предлагает себя сварщиком: 15 лет опыта, хочет в Германию и выехать может хоть завтра.',
    facts: { опыт: '15 лет', 'когда готов выехать': 'хоть завтра' },
    rating: 'good',
  }),
  welder({
    at: { week: 1, day: 1 },
    tail: '2111',
    text: '👨‍🏭 ИЩУ РАБОТУ\n🔹 сварщик MIG/MAG, электрод\n🔹 опыт 9 лет\n🔹 паспорт ЕС 🇷🇴\n📍 Германия (любой город)',
    answers: {
      seeker: ['yes', 'ИЩУ РАБОТУ … сварщик'],
      germany: ['yes', 'Германия (любой город)'],
      experience: ['yes', 'опыт 9 лет'],
      employer: ['no', 'ИЩУ РАБОТУ'],
    },
    explanation: 'Всё по пунктам: 9 лет опыта, паспорт ЕС, любой город Германии.',
    facts: { опыт: '9 лет', паспорт: 'паспорт ЕС' },
    rating: 'good',
  }),
  welder({
    at: { week: 1, day: 3 },
    tail: '2130',
    text: 'ishu rabotu, ya svarshik 3 goda, pasport ES est. interesuet rabota s zhilyem',
    answers: {
      seeker: ['yes', 'ishu rabotu, ya svarshik'],
      experience: ['yes', 'ya svarshik 3 goda'],
      employer: ['no', 'ishu rabotu'],
    },
    explanation: 'Сварщик с тремя годами опыта и паспортом ЕС просит работу с жильём, но страну не называет.',
    toClarify: 'Согласен ли на Германию.',
    facts: { опыт: '3 goda', паспорт: 'pasport ES est' },
    rating: 'good',
    reason: 'Позвонили: в Германию согласен',
  }),
  welder({
    at: { week: 1, day: 4 },
    tail: '2112',
    text: 'Buna, caut de lucru pentru fratele meu, e sudor din 2018, vrea in Germania pe termen lung. Pasaport romanesc are.',
    answers: {
      seeker: ['yes', 'caut de lucru pentru fratele meu, e sudor'],
      germany: ['yes', 'in Germania'],
      experience: ['yes', 'sudor din 2018'],
      employer: ['no', 'caut de lucru pentru fratele meu'],
    },
    explanation: 'Ищут работу для брата-сварщика, надолго и в Германии.',
    facts: { опыт: 'din 2018', паспорт: 'Pasaport romanesc' },
    rating: 'good',
  }),
  welder({
    at: { week: 0, day: 0 },
    tail: '2113',
    text: 'Ищу работу сварщиком в Германии, опыт 7 лет, полуавтомат, паспорт ЕС, могу выехать через неделю',
    answers: {
      seeker: ['yes', 'Ищу работу сварщиком'],
      germany: ['yes', 'в Германии'],
      experience: ['yes', 'опыт 7 лет'],
      employer: ['no', 'Ищу работу'],
    },
    explanation: 'Прямое объявление: Германия, 7 лет опыта, выехать может через неделю.',
    facts: { опыт: '7 лет', паспорт: 'паспорт ЕС', 'когда готов выехать': 'через неделю' },
    rating: 'good',
  }),
  welder({
    at: { week: 0, day: 1 },
    tail: '2114',
    text: 'sudor cu 14 ani vechime caut de lucru in Germania. Nu beau, nu fumez. Pot iesi la lucru de luni',
    answers: {
      seeker: ['yes', 'sudor cu 14 ani vechime caut de lucru'],
      germany: ['yes', 'in Germania'],
      experience: ['yes', '14 ani vechime'],
      employer: ['no', 'caut de lucru'],
    },
    explanation: 'Сварщик с 14 годами стажа ищет работу в Германии и готов выйти с понедельника.',
    facts: { опыт: '14 ani', 'когда готов выехать': 'de luni' },
    rating: 'good',
  }),
];

/* The request for a house is 12 days old, on a Sunday that is a Tuesday: no slot here before the Wednesday. */
const RATED_HOUSES: DemoAdvert[] = [
  {
    source: 'housing',
    at: { week: 1, day: 2 },
    text: `Сдаю квартиру в Рудове, 1 комната 25 м2, 690 евро. только одному человеку ${berlin('022')}`,
    review: {
      request: 'house',
      answers: {
        rent: ['yes', 'Сдаю квартиру'],
        place: ['yes', 'в Рудове'],
        price: ['yes', '690 евро'],
        agent: ['unknown'],
        pets: ['unknown'],
      },
      explanation: 'Рудов рядом и дёшево, но квартира на одного человека.',
      facts: { цена: '690 евро', район: 'в Рудове', 'сколько комнат': '1 комната 25 м2' },
      contacts: phone(berlin('022')),
      rating: 'bad',
      reason: 'Нам надо поселить четверых, одна комната никак не подойдёт',
    },
  },
  {
    source: 'housing',
    at: { week: 1, day: 3 },
    text: `Сдаётся квартира в Шёнефельде, 2 комнаты, 1050 € тёплая. Без посредников, от хозяйки ${berlin('021')}`,
    review: {
      request: 'house',
      answers: {
        rent: ['yes', 'Сдаётся квартира'],
        place: ['yes', 'в Шёнефельде'],
        price: ['yes', '1050 € тёплая'],
        agent: ['no', 'Без посредников'],
        pets: ['unknown'],
      },
      explanation: 'Квартира в самом Шёнефельде от хозяйки, в пределах цены.',
      facts: { цена: '1050 € тёплая', район: 'в Шёнефельде', 'сколько комнат': '2 комнаты' },
      contacts: phone(berlin('021')),
      rating: 'good',
    },
  },
  {
    source: 'housing',
    at: { week: 1, day: 3 },
    text: `Haus zu vermieten in Schönefeld, 4 Zimmer, 1.190 € kalt, ab sofort. Besichtigung am Samstag. ${berlin('023')}`,
    review: {
      request: 'house',
      answers: {
        rent: ['yes', 'Haus zu vermieten'],
        place: ['yes', 'in Schönefeld'],
        // «kalt» is without the utilities: what it comes to a month is not said.
        price: ['unknown'],
        agent: ['unknown'],
        pets: ['unknown'],
      },
      explanation: 'Дом в Шёнефельде, но 1190 евро — без коммунальных, полная цена не названа.',
      toClarify: 'Сколько выйдет с коммунальными.',
      facts: { цена: '1.190 € kalt', район: 'Schönefeld', 'сколько комнат': '4 Zimmer' },
      contacts: phone(berlin('023')),
      rating: 'bad',
      reason: 'Узнали: с коммунальными выходит дороже 1200',
    },
  },
  {
    source: 'housing',
    at: { week: 1, day: 4 },
    text: `Vermiete Wohnung in Schulzendorf, 3 Zimmer, 1.080 € warm, provisionsfrei von privat. Hund kein Problem. ${berlin('024')}`,
    review: {
      request: 'house',
      answers: {
        rent: ['yes', 'Vermiete Wohnung'],
        place: ['yes', 'in Schulzendorf'],
        price: ['yes', '1.080 € warm'],
        agent: ['no', 'von privat'],
        pets: ['yes', 'Hund kein Problem'],
      },
      explanation: 'Трёхкомнатная квартира в Шульцендорфе рядом с Шёнефельдом, без комиссии, с собакой можно.',
      facts: { цена: '1.080 € warm', район: 'Schulzendorf', 'сколько комнат': '3 Zimmer' },
      contacts: phone(berlin('024')),
      rating: 'good',
    },
  },
];

const RATED_SOFAS: DemoAdvert[] = [
  {
    source: 'gifts',
    at: { week: 2, day: 2 },
    text: `Отдам диван даром, Марцан. Старый но крепкий, вынести поможем, лифт есть. ${berlin('031')}`,
    review: {
      request: 'sofa',
      answers: {
        sofa: ['yes', 'Отдам диван'],
        free: ['yes', 'даром'],
        berlin: ['yes', 'Марцан'],
        help: ['yes', 'вынести поможем'],
      },
      explanation: 'Диван отдают даром в Марцане и помогут вынести.',
      facts: { район: 'Марцан', доставка: 'вынести поможем' },
      contacts: phone(berlin('031')),
      rating: 'good',
    },
  },
  {
    source: 'gifts',
    at: { week: 2, day: 3 },
    text: `Диван отдам бесплатно, Берлин Нойкёльн. Угловой, 3 метра, 4 этаж без лифта, выносить самим ${berlin('032')}`,
    review: {
      request: 'sofa',
      answers: {
        sofa: ['yes', 'Диван отдам'],
        free: ['yes', 'бесплатно'],
        berlin: ['yes', 'Берлин Нойкёльн'],
        help: ['no', 'выносить самим'],
      },
      explanation: 'Угловой диван даром в Нойкёльне, но выносить самим с четвёртого этажа.',
      facts: { район: 'Нойкёльн', доставка: 'выносить самим' },
      contacts: phone(berlin('032')),
      rating: 'bad',
      reason: 'Три метра, в комнату не встанет',
    },
  },
  {
    source: 'gifts',
    at: { week: 2, day: 4 },
    text: 'Отдаем бесплатно кое что из мягкой мебели, в субботу переезжаем. Берлин Лихтенберг, фото скину в лс',
    review: {
      request: 'sofa',
      answers: {
        sofa: ['unknown'],
        free: ['yes', 'бесплатно'],
        berlin: ['yes', 'Берлин Лихтенберг'],
        help: ['unknown'],
      },
      explanation: 'Даром и в Берлине, но есть ли там диван, не сказано.',
      toClarify: 'Есть ли среди мебели диван.',
      facts: { район: 'Лихтенберг' },
      rating: 'bad',
      reason: 'Оказалось только кресла',
    },
  },
  {
    source: 'gifts',
    at: { week: 1, day: 1 },
    text: `Отдаю диван-кровать, бесплатно, Берлин Трептов. Серый, без пятен. Завтра могу сам привезти ${berlin('033')}`,
    review: {
      request: 'sofa',
      answers: {
        sofa: ['yes', 'Отдаю диван-кровать'],
        free: ['yes', 'бесплатно'],
        berlin: ['yes', 'Берлин Трептов'],
        help: ['yes', 'могу сам привезти'],
      },
      explanation: 'Диван-кровать даром в Трептове, и хозяин сам его привезёт.',
      facts: { район: 'Трептов', доставка: 'сам привезти' },
      contacts: phone(berlin('033')),
      rating: 'good',
    },
  },
];

/* Taken back by a person from what the quick screen dropped, while it still knew little. */
const RESCUED: DemoAdvert = {
  source: 'jobs',
  author: 'Юрий',
  at: { week: 5, day: 2 },
  text: `Ищу работу в Германии что нибудь по металлу. 6 лет отработал на заводе металлоконструкций, паспорт румынский права В. Юрий ${moldovan('2401')}`,
  review: {
    request: 'welders',
    answers: {
      seeker: ['unknown'],
      germany: ['yes', 'в Германии'],
      experience: ['unknown'],
      employer: ['no', 'Ищу работу'],
      prepay: ['unknown'],
    },
    explanation: 'Ищет работу «по металлу» в Германии, но сварщик ли он, из объявления не видно.',
    toClarify: 'Варил ли на заводе и каким способом.',
    facts: { паспорт: 'паспорт румынский' },
    contacts: phone(moldovan('2401')),
    rating: 'good',
    reason: 'Спросили: на заводе варил полуавтоматом',
    manual: true,
  },
};

/* The detailed review turned these down. */
const TURNED_DOWN: DemoAdvert[] = [
  {
    source: 'jobs',
    at: { back: 1 },
    text: `Ищем сварщиков в Германию! 15-17 евро/час, 200 часов в месяц, жилье 10 евро в сутки, проезд компенсируем. Паспорт ЕС обязателен. Звоните ${moldovan('2501')} Алена`,
    review: {
      request: 'welders',
      answers: {
        seeker: ['no', 'Ищем сварщиков'],
        germany: ['unknown'],
        experience: ['unknown'],
        employer: ['yes', 'Ищем сварщиков в Германию'],
        prepay: ['unknown'],
      },
      explanation: 'Это вакансия: сварщиков ищет работодатель, а не человек ищет работу.',
    },
  },
  {
    source: 'jobs',
    at: { back: 3 },
    text: `По профессии сварщик но врач запретил, глаза. Ищу место водителя кат. В и С Германия или Польша. ${moldovan('2502')}`,
    review: {
      request: 'welders',
      answers: {
        seeker: ['no', 'Ищу место водителя'],
        germany: ['yes', 'Германия или Польша'],
        experience: ['unknown'],
        employer: ['no', 'Ищу место водителя'],
        prepay: ['unknown'],
      },
      explanation: 'Бывший сварщик, сейчас ищет работу водителем.',
    },
  },
  {
    source: 'housing',
    at: { back: 2 },
    text: `Сниму дом в Шенефельде или рядом до 1200 евро в месяц, нас 4 человека все работаем, не шумные ${berlin('053')}`,
    review: {
      request: 'house',
      answers: {
        rent: ['no', 'Сниму дом'],
        place: ['yes', 'в Шенефельде'],
        price: ['yes', 'до 1200 евро'],
        agent: ['unknown'],
        pets: ['unknown'],
      },
      explanation: 'Здесь дом ищут, а не сдают.',
    },
  },
  {
    source: 'housing',
    at: { back: 4 },
    text: `Сдаётся дом в Шёнефельде 🏡 5 комнат, мебель, интернет. 1700 евро в месяц. Комиссия агентству один месяц аренды ${berlin('054')}`,
    review: {
      request: 'house',
      answers: {
        rent: ['yes', 'Сдаётся дом'],
        place: ['yes', 'в Шёнефельде'],
        price: ['no', '1700 евро в месяц'],
        agent: ['yes', 'Комиссия агентству'],
        pets: ['unknown'],
      },
      explanation: 'Место хорошее, но дороже предела и с комиссией агентству.',
    },
  },
];

/* Dropped by the quick screen: they suit no request. */
const DROPPED: DemoAdvert[] = [
  {
    source: 'jobs',
    at: { back: 0 },
    text: 'Народ а сколько сейчас платят на стройке в Германии? сосед говорит 4 тысячи чистыми чет не верится',
  },
  {
    source: 'jobs',
    at: { back: 2 },
    text: `Пассажирские перевозки Кишинев - Берлин каждую среду и субботу, от двери до двери, 90 евро, берем посылки ${moldovan('2601')}`,
  },
  {
    source: 'housing',
    at: { back: 3 },
    text: 'Einfamilienhaus in Großziethen zu verkaufen, 160 m², Baujahr 1998, Keller, Garage, 489.000 € VB, von privat.',
  },
  {
    source: 'gifts',
    at: { back: 1 },
    text: 'отдам коляску и детские вещи на 1-2 года, самовывоз Панков, писать в личку',
  },
  {
    source: 'pasted',
    at: { back: 5 },
    text: 'Продам сварочный аппарат инвертор 200А, кабеля по 3 м, маска хамелеон в подарок. Пользовался одно лето на даче.',
  },
];

export const ADVERTS: DemoAdvert[] = [
  ...FRESH,
  ...RATED_WELDERS,
  ...RATED_HOUSES,
  ...RATED_SOFAS,
  RESCUED,
  ...TURNED_DOWN,
  ...DROPPED,
];

/* The background: adverts that came, were sorted out and are long deleted. Fixed, repeated in turn. */
export const DAY_TOTALS = [9, 11, 7, 13, 8, 12, 6, 14, 10, 8, 11];
