import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { searchItems, searchMatches, searchRequests, searchSources } from '@/db/schema';
import { addTestRoom, createTestDb } from '@/test/db';
import { bestTime } from '@/test/speed';
import { DAY_MS, EXAMPLES_MAX, MAX_TEXT_LENGTH } from './const';
import { getExamples, withoutContacts } from './examples';

const NOW = Date.UTC(2026, 11, 28, 12);

let db: Db;
let requestId: number;

beforeEach(async () => {
  db = await createTestDb();
  requestId = await addRequest(db);
});

async function addRequest(room: Db): Promise<number> {
  const [row] = await room
    .insert(searchRequests)
    .values({
      roomId: room.roomId,
      kind: 'other',
      title: 'Flat',
      text: 'Flat',
      brief: { looking: 'flat', author: '', geography: '', languages: '', extract: [] },
      updatedAt: NOW,
    })
    .returning({ id: searchRequests.id });
  return row.id;
}

let next = 0;

/** A finding the program and the employee both like, unless told otherwise. */
async function addRated(
  room: Db,
  text: string | null,
  set: Partial<typeof searchMatches.$inferInsert> = {},
): Promise<void> {
  next += 1;
  const { roomId } = room;
  const [source] = await room
    .insert(searchSources)
    .values({ roomId, kind: 'manual', externalId: `s${next}`, title: 'Chat' })
    .returning({ id: searchSources.id });
  const [item] = await room
    .insert(searchItems)
    .values({
      roomId,
      sourceId: source.id,
      externalId: `x${next}`,
      text,
      receivedAt: NOW,
      textHash: 'hash',
      screenState: 'done',
      expiresAt: NOW + DAY_MS,
    })
    .returning({ id: searchItems.id });
  await room.insert(searchMatches).values({
    roomId,
    requestId,
    itemId: item.id,
    reason: 'screen',
    state: 'done',
    verdict: 'fits',
    rating: 'good',
    ratedAt: NOW,
    createdAt: NOW,
    ...set,
  });
}

async function texts(room: Db, request: number, limit?: number): Promise<string[]> {
  return (await getExamples(room, request, limit)).map(({ text }) => text);
}

/** The texts in the order they are chosen in: every next limit lets in one more. */
async function chosen(count: number): Promise<string[]> {
  const order: string[] = [];
  for (let limit = 1; limit <= count; limit += 1) {
    order.push(...(await texts(db, requestId, limit)).filter((text) => !order.includes(text)));
  }
  return order;
}

describe('getExamples', () => {
  it('gives nothing when nothing is rated', async () => {
    await addRated(db, 'unrated', { rating: 'none', ratedAt: null });
    expect(await getExamples(db, requestId)).toEqual([]);
  });

  it('gives the rating, the reason and the text, both without contacts', async () => {
    await addRated(db, 'Сдаю комнату, 300 евро. Тел. 069123456', { ratingReason: 'Ответил на +373 69 123 456' });
    await addRated(db, 'Ищу комнату, пишите @ivan', { rating: 'bad', ratingReason: null });
    expect(await getExamples(db, requestId)).toEqual([
      { good: true, reason: 'Ответил на [contact]', text: 'Сдаю комнату, 300 евро. Тел. [contact]' },
      { good: false, reason: null, text: 'Ищу комнату, пишите [contact]' },
    ]);
  });

  it('takes the good ones the program did not find fit first, then the latest rated', async () => {
    await addRated(db, 'found by hand', { reason: 'manual', ratedAt: NOW - 9 });
    await addRated(db, 'called unfit', { verdict: 'no', ratedAt: NOW - 8 });
    await addRated(db, 'never reviewed', { state: 'error', verdict: null, ratedAt: NOW - 3 });
    await addRated(db, 'same moment, first', { ratedAt: NOW - 2 });
    await addRated(db, 'same moment, second', { ratedAt: NOW - 2 });
    await addRated(db, 'latest', { verdict: 'maybe', ratedAt: NOW - 1 });
    expect(await chosen(6)).toEqual([
      'called unfit',
      'found by hand',
      'latest',
      'same moment, second',
      'same moment, first',
      'never reviewed',
    ]);
  });

  it('takes the bad ones the program did not find unfit first, then the latest rated', async () => {
    const rating = 'bad';
    await addRated(db, 'called fit', { rating, verdict: 'fits', ratedAt: NOW - 9 });
    await addRated(db, 'called maybe', { rating, verdict: 'maybe', ratedAt: NOW - 8 });
    await addRated(db, 'never reviewed', { rating, state: 'error', verdict: null, ratedAt: NOW - 3 });
    await addRated(db, 'found by hand, called unfit', { rating, reason: 'manual', verdict: 'no', ratedAt: NOW - 2 });
    await addRated(db, 'called unfit', { rating, verdict: 'no', ratedAt: NOW - 1 });
    expect(await chosen(5)).toEqual([
      'called maybe',
      'called fit',
      'called unfit',
      'found by hand, called unfit',
      'never reviewed',
    ]);
  });

  // The bad ones here are disagreements and the good ones are not: a turn does not depend on that.
  it.each([
    [3, 3, 'good 1, bad 1, good 2, bad 2, good 3, bad 3'],
    [1, 4, 'good 1, bad 1, bad 2, bad 3, bad 4'],
    [4, 1, 'good 1, bad 1, good 2, good 3, good 4'],
    [0, 2, 'bad 1, bad 2'],
    [2, 0, 'good 1, good 2'],
  ])('takes %i good and %i bad ones in turn', async (good, bad, order) => {
    for (let n = 1; n <= good; n += 1) await addRated(db, `good ${n}`, { ratedAt: NOW - n });
    for (let n = 1; n <= bad; n += 1) await addRated(db, `bad ${n}`, { rating: 'bad', ratedAt: NOW - n });
    expect((await chosen(good + bad)).join(', ')).toBe(order);
  });

  it('takes no more than the prompt has room for, unless told otherwise', async () => {
    for (let n = 0; n <= EXAMPLES_MAX; n += 1) await addRated(db, `advert ${n}`);
    expect(await getExamples(db, requestId)).toHaveLength(EXAMPLES_MAX);
  });

  it('answers in the order of the pairs, whatever the order of choice', async () => {
    await addRated(db, 'chosen third', { rating: 'bad', ratedAt: NOW - 1 });
    await addRated(db, 'chosen first');
    await addRated(db, 'chosen second', { rating: 'bad' });
    expect(await texts(db, requestId)).toEqual(['chosen third', 'chosen first', 'chosen second']);
  });

  it('leaves out the pairs whose review is still ahead', async () => {
    for (const state of ['waiting', 'taken', 'done', 'error'] as const) await addRated(db, state, { state });
    expect(await texts(db, requestId)).toEqual(['done', 'error']);
  });

  it('leaves out other requests', async () => {
    await addRated(db, 'this one');
    await addRated(db, 'another one', { requestId: await addRequest(db) });
    expect(await texts(db, requestId)).toEqual(['this one']);
  });

  it('gives no place to an advert without a text', async () => {
    await addRated(db, 'words', { ratedAt: NOW - 1 });
    for (const text of [null, '']) await addRated(db, text);
    expect(await texts(db, requestId, 1)).toEqual(['words']);
  });

  it('cuts long texts and reasons', async () => {
    await addRated(db, 'я'.repeat(1001), { ratingReason: 'я'.repeat(301) });
    expect(await getExamples(db, requestId)).toEqual([
      { good: true, reason: 'я'.repeat(300), text: 'я'.repeat(1000) },
    ]);
  });

  it('leaves no piece of a phone at the cut', async () => {
    const words = (length: number) => 'слово '.repeat(length / 6);
    const phone = '+373 69 123 456 вечером';
    await addRated(db, words(990) + phone, { ratingReason: words(294) + phone });
    expect(await getExamples(db, requestId)).toEqual([
      { good: true, reason: words(294).trimEnd(), text: `${words(990)}[contact]` },
    ]);
  });

  it('keeps to its own room', async () => {
    const other = await addTestRoom(db, 'Other');
    const otherRequestId = await addRequest(other);
    await addRated(db, 'ours');
    await addRated(other, 'theirs', { requestId: otherRequestId });

    expect(await texts(db, requestId)).toEqual(['ours']);
    expect(await texts(other, otherRequestId)).toEqual(['theirs']);
    expect(await texts(db, otherRequestId)).toEqual([]);
    expect(await texts(other, requestId)).toEqual([]);
  });
});

describe('withoutContacts', () => {
  it.each([
    'http://example.com',
    'https://example.com/flats?rooms=2#photo',
    'HTTPS://EXAMPLE.COM',
    'www.example.com/flats',
    't.me/ivan_petrov',
    'T.me/+AbCdEf',
    'telegram.me/ivan',
    'wa.me/37369123456',
    'viber://chat?number=%2B37369123456',
    'viber.com/ivan',
    'facebook.com/ivan.petrov',
    'fb.com/ivan',
    'm.me/ivan',
    'instagram.com/ivan',
    'vk.com/id1',
    'ok.ru/profile/1',
    'fb.me/ivan.petrov',
    'vk.me/id1',
    'chat.whatsapp.com/AbCdEf123',
    'messenger.com/t/ivan.petrov',
    '69 123 456',
    '69123456',
    '79-123-456',
    '69\t123\t456',
    '69/123/456',
    '691/23/456',
    '6129-9580',
    '6129 9580',
    '6129/9580',
    'ivan.petrov+flat@mail.example.com',
    '@ivan_petrov',
    '@ivan.petrov',
    '069123456',
    '+37369123456',
    '00373 69 123 456',
    '+373 (69) 12-34-56',
    '(069) 123-456',
    '(+373) 69 123 456',
    '069.123.456',
    '0 6 9 1 2 3 4 5 6',
    '069 – 123 — 456',
    '022/12-34-56',
    '069\u00a0123\u00a0456',
    '069\u200b123\u200b456',
    // digits of a «font», as people decorate their posts
    '𝟬𝟲𝟵 𝟭𝟮𝟯 𝟰𝟱𝟲',
    '069 123 456 069 654 321',
    '069 123\n456',
  ])('takes out %j', (contact) => {
    expect(withoutContacts(`Звоните: ${contact} вечером`)).toBe('Звоните: [contact] вечером');
  });

  it.each([
    '1200 евро',
    '800-1200 €',
    '10 000 евро',
    '1 050 000 лей',
    'Сдаю 2 комнаты, 45 м², 3/5 этаж, 300 евро + свет',
    'С 01.09.2026 до 31.12.2026, звонить с 9:00 до 18:00',
    'Есть Viber и Telegram, сайт book.ru, агент M.Melnic',
    'Есть Viber и Telegram, сайт book.ru',
    'Есть Instagram, пишите туда',
    '6500 7500',
    // two round numbers are a pay even without a currency
    '6500-7500',
    '6500/7500',
    '7500 - 9000 лей',
    '7000/8000 lei',
    '6520-7380 лей',
    // a row of a table: the number in the column before is no part of the range
    '5\t6520-7380 лей',
    'Смена 06:00-14:00',
    '29.12.2026',
    '65 000',
    '700 000',
    '176 500 км',
    'Этаж 3/5\n800-1200 €',
    'Зарплата 10 000-15 000 лей',
    '1200/1500/1800 €',
    '10.000 – 15.000 lei',
    '10000-15000 MDL',
    'Дома (65 000-100 000 €)',
    '69 000 - 100 000€',
    '10 000-15 000 лей',
    '1 500 000 – 2 000 000 lei',
    '900-1200 €',
    // the line above a price ends in a zero of its own
    'График: 08:00-17:00\n10000-15000 lei',
    '01.02.2026\n10000-15000 lei',
    'Звонить до 20:00\n800-1200 €',
    // up to three spaces in a row are left in an advert
    'Платим 1   800   -   2   400 евро',
    'Платим 1  800 - 2  400   €',
    'Платим 1 800 - 2 400 евро',
    'Платим 10   000   -   15   000 лей',
    'Платим 10  000-15  000 лей',
    'Платим 1   500   000 – 2   000   000   lei',
    'Комнаты 300/350/400/450 €',
    'Есть фото в инстаграме и на book.ru',
    'Оклад 10 000 - 15 000 гривен',
    '10 000-15 000 злотых',
    '10 000-15 000 złotych',
    // round prices from a hundred up, however many
    '125/175/225 €',
    '325/375/425/475 €',
    '15 000-20 000 лей',
    'инструмент свой, телега дров',
    'Есть Telegram. Website book.ru',
  ])('leaves %j as it is', (text) => {
    expect(withoutContacts(text)).toBe(text);
  });

  it.each([
    ['Telegram ivan_petrov', 'Telegram [contact]'],
    ['тг: ivan_petrov', 'тг: [contact]'],
    ['insta: ivan.petrov', 'insta: [contact]'],
    ['skype: live:ivan.petrov', 'skype: [contact]'],
    ['069 123\n456', '[contact]'],
    ['+373 69\n123 456', '[contact]'],
    ['069 123 456 500 евро', '[contact] евро'],
    ['069-123-456', '[contact]'],
    ['0691 23 456 / 078 123 456', '[contact]'],
    // a phone with hyphens before a price is not a range of prices
    ['Тел 69-123-456 500 €', 'Тел [contact] €'],
    ['691-234-567 500 €', '[contact] €'],
    ['8-916-123-45-67 / 30000 руб', '[contact] руб'],
    ['1978 069-123-456 / 1200 €', '[contact] €'],
    ['Sunați 69   123   456 seara', 'Sunați [contact] seara'],
    ['Sunați 69  123  456 seara', 'Sunați [contact] seara'],
    ['Sunați 69 123 456 seara', 'Sunați [contact] seara'],
    // three groups without a zero: the last one has swallowed the price
    ['Тел 691-834-567 500 €', 'Тел [contact] €'],
    ['Тел 722-845-678 300 €', 'Тел [contact] €'],
    ['Тел 512-634-789 500 zł', 'Тел [contact] zł'],
    // the groups of a phone are whatever they are, the prices of a longer list are round
    ['Тел 512-634-789 / 800 zł', 'Тел [contact] zł'],
    ['Tel. 512-634-789 €500', 'Tel. [contact] €500'],
    ['691-834-56 500 €', '[contact] €'],
    ['6012-7456 / 8000 лей', '[contact] лей'],
    ['380-671-734-867 / 8000 грн', '[contact] грн'],
    // round groups too, but no list of prices starts under a hundred
    ['Тел 65-125-455 €500', 'Тел [contact] €500'],
    // a Moldovan mobile without its zero, grouped as with it
    ['Тел 691-23-456', 'Тел [contact]'],
    ['Тел 691 23 456', 'Тел [contact]'],
    ['691.23.456', '[contact]'],
    ['373-691-23-456 €', '[contact] €'],
    ['0-691-23-456 €', '[contact] €'],
    ['69-123-45-67 €', '[contact] €'],
    // the name of a messenger in another case or with an article
    ['Пишите в телеграме ivan_petrov', 'Пишите в телеграме [contact]'],
    ['Пишите в инстаграме ivan_petrov', 'Пишите в инстаграме [contact]'],
    ['Пишите в инсте ivan_petrov', 'Пишите в инсте [contact]'],
    ['Пишите в скайпе ivan_petrov', 'Пишите в скайпе [contact]'],
    ['telegramm ivan_petrov', 'telegramm [contact]'],
    ['Scrieți pe telegramul ivan_petrov', 'Scrieți pe telegramul [contact]'],
    ['Scrieți pe instagramul ivan_petrov', 'Scrieți pe instagramul [contact]'],
    ['Scrieți pe skype-ul ivan_petrov', 'Scrieți pe skype-ul [contact]'],
    ['в телегу ivan_petrov', 'в телегу [contact]'],
    ['тг. ivan_petrov', 'тг. [contact]'],
    ['инст: ivan_petrov', 'инст: [contact]'],
    ['instagramm ivan_petrov', 'instagramm [contact]'],
    ['у телеграмі ivan_petrov', 'у телеграмі [contact]'],
    ['na telegramie ivan_petrov', 'na telegramie [contact]'],
    // Ukrainian and Polish forms
    ['в інстаграмі ivan_petrov', 'в інстаграмі [contact]'],
    ['інстаграм ivan_petrov', 'інстаграм [contact]'],
    ['інста ivan_petrov', 'інста [contact]'],
    ['у скайпі ivan_petrov', 'у скайпі [contact]'],
    ['na instagramie ivan_petrov', 'na instagramie [contact]'],
    ['в інсті ivan_petrov', 'в інсті [contact]'],
    // a label glued to the number reads as a name: the whole phone goes with it
    ['Пишите в тг.\nTel.069-123-456', 'Пишите в тг.\n[contact]'],
    ['Пишите в телегу\ntel:069 123 456', 'Пишите в телегу\n[contact]'],
    ['na telegramie tel.512-634-789', 'na telegramie [contact]'],
    ['Есть тг. WhatsApp:069 123 456', 'Есть тг. [contact]'],
    ['Viber, WhatsApp, Telegram tel.069 123 456', 'Viber, WhatsApp, Telegram [contact]'],
    ['тг ivan69 5000 лей', 'тг [contact] 5000 лей'],
    // the edges of that rule: a tail of just five digits, and a price after a name not ending in a digit
    ['тг Tel.0691 23 456', 'тг [contact]'],
    ['тг ivan_petrov 15 000 лей', 'тг [contact] 15 000 лей'],
  ])('makes %j into %j', (text, expected) => {
    expect(withoutContacts(text)).toBe(expected);
  });

  it.each(['Тел 069123456 / 500 евро', 'Тел 69 123 456 / 500 €', 'Тел +373 69 123 456 / 500 €'])(
    'does not take the phone in %j for a price',
    (text) => {
      expect(withoutContacts(text)).toMatch(/^Тел \[contact\]\D*$/u);
    },
  );

  it('keeps the price on the line above a phone', () => {
    expect(withoutContacts('Цена 500\n069\u00a0123\u00a0456\n069 654 321\n2 комнаты')).toBe(
      'Цена 500\n[contact]\n[contact]\n2 комнаты',
    );
  });

  it('leaves no digit of a phone written in keycaps', () => {
    const phone = [...'069123456'].map((digit) => `${digit}\ufe0f\u20e3`).join('');
    expect(withoutContacts(`Звоните: ${phone}`)).toMatch(/^Звоните: \[contact\]\P{Nd}*$/u);
  });

  it('reads a long text fast, whatever is in it', () => {
    // Far longer than any advert: there a pattern that rescans the text takes many seconds.
    const length = 30 * MAX_TEXT_LENGTH;
    const parts = ['1', ' ', '1 ', ' 1-', '1234567 x', '(', '+', 'a', 'a.', 'a@', '@', '@a.', 'a@a.', 'a:', 't.me'];
    const longer = ['1\t', '6129-9580\t', '12 34-5 - 678 9-', '69 000 ', 'в инстаграме '];
    const worst = [
      ...[...parts, ...longer].map((part) => part.repeat(length / part.length)),
      `${'1000-'.repeat(length / 5)}1 1 €`,
      `${'1'.repeat(length)} €`,
      `12345678${' '.repeat(length)}x`,
      `12345678${'\t'.repeat(length)}x`,
      `tg${' '.repeat(length)}`,
      `tg ${'a.'.repeat(length / 2)}`,
      `a@${'a'.repeat(length)}`,
      `a@${'a.'.repeat(length / 2)}`,
      `тг ivan${'1 '.repeat(length / 2)}`,
    ];
    for (const text of worst) {
      expect(bestTime(() => withoutContacts(text)), text.slice(0, 20)).toBeLessThan(2000);
    }
    expect(withoutContacts('1'.repeat(MAX_TEXT_LENGTH))).toBe('[contact]');
    expect(withoutContacts(' '.repeat(MAX_TEXT_LENGTH))).toBe(' '.repeat(MAX_TEXT_LENGTH));
  });
});
