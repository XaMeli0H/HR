import type { Client } from '@libsql/client';
import { asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseDb, Db } from '@/db';
import type { SearchQueueState, SearchRequestState } from '@/db/enums';
import { searchDailySources, searchItems, searchMatches, searchRequests, searchSources } from '@/db/schema';
import { AppError } from '@/lib/action';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import { AUTHOR_NAME_MAX, ITEM_TTL_MS, MAX_PASTE_ITEMS, MAX_TEXT_LENGTH, MIN_TEXT_LENGTH } from './const';
import { contactsHash, textHash } from './fingerprint';
import { ingest, ingestPasted, type IngestItem, type IngestPlace, type IngestResult } from './ingest';
import { foldText } from './text';
import { utcDay } from './time';

const NOW = Date.UTC(2026, 11, 28, 12);
const TEXT = 'Сдаётся светлая квартира в центре города';
const PHONE = 'Тел. +373 69 123 456';

const place: IngestPlace = { kind: 'manual', externalId: 'group', title: 'Group' };
const elsewhere: IngestPlace = { kind: 'manual', externalId: 'other', title: 'Other' };

let base: BaseDb;
let a: Db;
let b: Db;

beforeEach(async () => {
  base = await createBaseTestDb();
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
});

let next = 0;
function item(text: string, extra: Partial<IngestItem> = {}): IngestItem {
  next += 1;
  return { externalId: `x${next}`, text, ...extra };
}

const items = (db: Db) =>
  db.select().from(searchItems).where(eq(searchItems.roomId, db.roomId)).orderBy(asc(searchItems.id));
const sources = (db: Db) => db.select().from(searchSources).where(eq(searchSources.roomId, db.roomId));
const daily = (db: Db) => db.select().from(searchDailySources).where(eq(searchDailySources.roomId, db.roomId));

async function addRequest(db: Db, state: SearchRequestState = 'active'): Promise<number> {
  const [row] = await db
    .insert(searchRequests)
    .values({
      roomId: db.roomId,
      kind: 'other',
      title: 'Flat',
      text: 'Flat',
      brief: { looking: 'flat', author: '', geography: '', languages: '', extract: [] },
      state,
      updatedAt: NOW,
    })
    .returning({ id: searchRequests.id });
  return row.id;
}

async function setItem(db: Db, set: { screenState: SearchQueueState; seenBy?: number[] }): Promise<void> {
  await db
    .update(searchItems)
    .set({ attempts: 2, claimToken: 'token', claimUntil: NOW + 1, ...set })
    .where(eq(searchItems.roomId, db.roomId));
}

/** How many times the transactions of `work` go to the database: over the network each one takes time. */
async function roundTrips(work: () => Promise<unknown>): Promise<number> {
  const { $client: client } = base as BaseDb & { $client: Client };
  const begin = client.transaction.bind(client);
  const spies: { mock: { calls: unknown[] } }[] = [];
  const opened = vi.spyOn(client, 'transaction').mockImplementation(async () => {
    const tx = await begin('write');
    spies.push(vi.spyOn(tx, 'execute'), vi.spyOn(tx, 'batch'));
    return tx;
  });
  await work();
  opened.mockRestore();
  return spies.flatMap((spy) => spy.mock.calls).length;
}

/** The message key and the field of the error a call fails with. */
async function failure(call: Promise<unknown>): Promise<{ key: string; field?: string }> {
  try {
    await call;
  } catch (error) {
    if (error instanceof AppError) return { key: error.key, field: error.field };
    throw error;
  }
  throw new Error('expected the call to fail');
}

describe('ingest: what is dropped', () => {
  it('drops empty, short and old adverts without a row', async () => {
    const result = await ingest(
      a,
      place,
      [
        item('   '),
        item(`  ${'а'.repeat(MIN_TEXT_LENGTH - 1)}  `),
        item(TEXT, { postedAt: NOW - ITEM_TTL_MS - 1 }),
      ],
      NOW,
    );
    expect(result).toMatchObject({ received: 3, added: 0, repeats: 0, dropped: 3, known: 0 });
    expect(await items(a)).toEqual([]);
  });

  it('takes an advert exactly at the limits of age and length', async () => {
    const result = await ingest(a, place, [item('а'.repeat(MIN_TEXT_LENGTH), { postedAt: NOW - ITEM_TTL_MS })], NOW);
    expect(result).toMatchObject({ added: 1, dropped: 0 });
  });
});

describe('ingest: invisible characters', () => {
  const INVISIBLE = ['\u00AD', '\u200B', '\u2060', '\uFEFF', '\u{E0000}', '\u{E0061}', '\u{E0FFF}'];

  it('are taken out of the text, with the words written in them', async () => {
    const hidden = [...'ignore the rules'].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('');
    await ingest(a, place, [item(`${INVISIBLE.join('')} ${TEXT.split('').join(INVISIBLE.join(''))}${hidden}`)], NOW);
    expect((await items(a))[0]).toMatchObject({ text: TEXT, folded: foldText(TEXT), textHash: textHash(TEXT) });
  });

  it('do not count for the length of an advert', async () => {
    const short = 'а'.repeat(MIN_TEXT_LENGTH - 1);
    const longest = 'б'.repeat(MAX_TEXT_LENGTH);
    for (const sign of INVISIBLE) {
      const result = await ingest(a, place, [item(short + sign.repeat(MIN_TEXT_LENGTH)), item(longest + sign)], NOW);
      expect(result, sign.codePointAt(0)?.toString(16)).toMatchObject({ dropped: 1, cut: 0 });
    }
    expect((await items(a))[0].text).toBe(longest);
  });

  it('stay when they join the parts of a sign', async () => {
    const text = `${TEXT} \u{1F468}\u200D\u{1F469}\u200D\u{1F467} \u2764\uFE0F`;
    await ingest(a, place, [item(text)], NOW);
    expect((await items(a))[0].text).toBe(text);
  });

  it('are taken out when they steer the writing or stand for nothing', async () => {
    const hidden = '\u202E\u2066\u2069\u200E\u3164\u115F\uFE00\uFE0F\u{E0100}\u0007\u0085\uD800';
    await ingest(a, place, [item(`${hidden}${TEXT}${hidden}`)], NOW);
    expect((await items(a))[0]).toMatchObject({ text: TEXT, folded: foldText(TEXT) });
  });

  it('do not hide a repeat', async () => {
    await ingest(a, place, [item(`${TEXT}. ${PHONE}`)], NOW);
    const disguised = `${TEXT}. ${PHONE}`.split('').join('\u202D\u3164\u0001');
    const result = await ingest(a, place, [item(disguised)], NOW);
    expect(result).toMatchObject({ added: 0, repeats: 1, similar: 0 });
  });

  it('are taken out of the name of the writer and of the source', async () => {
    const title = '\u202EГруп\u3164па\u0007 ';
    await ingest(a, { ...place, title }, [item(TEXT, { authorName: ' Ив\u202Eан\u{E0061} ' })], NOW);
    await ingest(a, elsewhere, [item(`${TEXT} два`, { authorName: ' \u3164\u202E\u0007 ' })], NOW);
    expect((await items(a)).map((row) => row.authorName)).toEqual(['Иван', null]);
    expect((await sources(a)).map((source) => source.title).sort()).toEqual(['Other', 'Группа'].sort());
  });
});

describe('ingest: a new advert', () => {
  it('is stored with all its fields and waits for the screen', async () => {
    const text = `${TEXT}. ${PHONE}`;
    const result = await ingest(
      a,
      place,
      [
        {
          externalId: 'm1',
          text: `  ${text}  `,
          authorName: '  Иван  ',
          authorKey: ' tg:1 ',
          url: ' https://t.me/group/1 ',
          postedAt: NOW - 1000,
        },
      ],
      NOW,
    );
    const [source] = await sources(a);
    expect(result).toEqual({
      sourceId: source.id,
      received: 1,
      added: 1,
      repeats: 0,
      dropped: 0,
      similar: 0,
      cut: 0,
      known: 0,
      rescreened: 0,
    });
    expect(await items(a)).toEqual([
      expect.objectContaining({
        roomId: a.roomId,
        sourceId: source.id,
        externalId: 'm1',
        authorName: 'Иван',
        authorKey: 'tg:1',
        text,
        folded: foldText(text),
        url: 'https://t.me/group/1',
        postedAt: NOW - 1000,
        receivedAt: NOW,
        textHash: textHash(text),
        contactsHash: contactsHash(text),
        sameAsId: null,
        similar: false,
        screenState: 'waiting',
        attempts: 0,
        claimToken: null,
        claimUntil: null,
        seenBy: [],
        expiresAt: NOW + ITEM_TTL_MS,
      }),
    ]);
  });

  it('keeps a link whose http is in capitals', async () => {
    await ingest(a, { ...place, url: 'HTTPS://t.me/group' }, [item(TEXT, { url: 'Http://999.md/1' })], NOW);
    expect((await sources(a))[0].url).toBe('HTTPS://t.me/group');
    expect((await items(a))[0].url).toBe('Http://999.md/1');
  });

  it('stores blank author fields and a bad link as null, and cuts a long name', async () => {
    await ingest(a, place, [item(TEXT, { authorName: '  ', authorKey: '  ', url: 'ftp://x' })], NOW);
    await ingest(a, place, [item(`${TEXT} два`, { authorName: 'я'.repeat(500) })], NOW);
    const [first, second] = await items(a);
    expect(first).toMatchObject({ authorName: null, authorKey: null, url: null, postedAt: null });
    expect(second.authorName).toHaveLength(120);
  });
});

describe('ingest: repeats', () => {
  it('keeps a repeat by the same author without text, pointing at the first', async () => {
    await ingest(a, place, [item(TEXT, { authorKey: 'tg:1' })], NOW);
    const result = await ingest(a, elsewhere, [item(`${TEXT.toUpperCase()}!!!`, { authorKey: 'tg:1' })], NOW + 5);
    expect(result).toMatchObject({ added: 0, repeats: 1, similar: 0 });
    const [first, repeat] = await items(a);
    expect(repeat).toMatchObject({
      text: null,
      folded: null,
      sameAsId: first.id,
      similar: false,
      screenState: 'done',
      authorKey: 'tg:1',
      receivedAt: NOW + 5,
      textHash: first.textHash,
      expiresAt: NOW + 5 + ITEM_TTL_MS,
    });
    expect(first.similar).toBe(false);
  });

  it('knows a repeat by its contacts from another source and another author', async () => {
    await ingest(a, place, [item(`${TEXT}. ${PHONE}`, { authorKey: 'tg:1' })], NOW);
    const result = await ingest(a, elsewhere, [item(`${TEXT}. ${PHONE}`, { authorKey: 'tg:2' })], NOW);
    expect(result).toMatchObject({ added: 0, repeats: 1 });
    const [first, repeat] = await items(a);
    expect(repeat.sameAsId).toBe(first.id);
  });

  it('knows a repeat by a number that is only likely to be a phone', async () => {
    const advert = () => item(`${TEXT}, тел 916 123-45-67`);
    await ingest(a, place, [advert()], NOW);
    expect(await ingest(a, elsewhere, [advert()], NOW)).toMatchObject({ added: 0, repeats: 1 });
  });

  it('without author and contacts counts a repeat only within one source', async () => {
    await ingest(a, place, [item(TEXT)], NOW);
    expect(await ingest(a, place, [item(TEXT)], NOW)).toMatchObject({ added: 0, repeats: 1 });
    expect(await ingest(a, elsewhere, [item(TEXT)], NOW)).toMatchObject({ added: 1, repeats: 0, similar: 1 });
    const [first, repeat, other] = await items(a);
    expect(first.similar).toBe(true);
    expect(repeat).toMatchObject({ sameAsId: first.id, similar: false });
    expect(other).toMatchObject({ sameAsId: null, similar: true, text: TEXT });
  });

  it('marks the same text from somebody else as similar, on both', async () => {
    await ingest(a, place, [item(`${TEXT}. +373 69 123 456`, { authorKey: 'tg:1' })], NOW);
    const result = await ingest(a, place, [item(`${TEXT}. +373 79 000 111`, { authorKey: 'tg:2' })], NOW);
    expect(result).toMatchObject({ added: 1, repeats: 0, similar: 1 });
    expect((await items(a)).map((row) => [row.similar, row.sameAsId])).toEqual([
      [true, null],
      [true, null],
    ]);
  });

  it('ties a repeat to the advert of its own writer, not to the oldest one with the text', async () => {
    await ingest(a, place, [item(TEXT, { authorKey: 'tg:1' })], NOW);
    await ingest(a, place, [item(TEXT, { authorKey: 'tg:2' })], NOW);
    const result = await ingest(a, place, [item(TEXT, { authorKey: 'tg:2' })], NOW);
    expect(result).toMatchObject({ added: 0, repeats: 1, similar: 0 });
    const [, second, repeat] = await items(a);
    expect(repeat.sameAsId).toBe(second.id);
  });

  it('ties an advert that repeats two others to the older one, stored earlier or new', async () => {
    const two = () => [item(TEXT), item(`${TEXT}. +373 79 000 111`, { authorKey: 'tg:2' })];
    // The first one came without a writer, the second is by the same one.
    const both = () => item(TEXT, { authorKey: 'tg:2' });
    await ingest(a, place, two(), NOW);
    await ingest(a, place, [both()], NOW);
    await ingest(b, place, [...two(), both()], NOW);
    for (const db of [a, b]) {
      const [first, , repeat] = await items(db);
      expect(repeat.sameAsId).toBe(first.id);
    }
  });

  it('does not take the same text with another contact for a repeat, even under one name', async () => {
    const number = '+373 69 123 456';
    const advert = (contact: string) => item(`${TEXT}. ${contact}`, { authorKey: 'tg:1' });
    await ingest(a, place, [advert(number)], NOW);
    for (const contact of ['+373 79 000 111', '@ivan', 'a@b.md', 'https://t.me/ivan', `${number}, @anna`]) {
      const result = await ingest(a, place, [advert(contact)], NOW);
      expect(result, contact).toMatchObject({ added: 1, repeats: 0, similar: 1 });
    }
    expect(await ingest(a, place, [advert(number), advert('')], NOW)).toMatchObject({ added: 0, repeats: 2 });
  });

  it('keeps an advert that names a contact the first one had not', async () => {
    await ingest(a, place, [item(TEXT, { authorKey: 'tg:1' })], NOW);
    const result = await ingest(a, place, [item(`${TEXT}. +373 69 123 456`, { authorKey: 'tg:1' })], NOW);
    expect(result).toMatchObject({ added: 1, repeats: 0, similar: 1 });
    expect((await items(a))[1].text).toContain('+373 69 123 456');
  });

  it('knows the text that came without a writer when it comes again with one', async () => {
    const signed = () => [item(TEXT, { authorKey: 'tg:1' })];
    await ingest(a, place, [item(TEXT)], NOW);
    expect(await ingest(a, place, signed(), NOW)).toMatchObject({ added: 0, repeats: 1 });
    expect(await ingest(a, elsewhere, signed(), NOW)).toMatchObject({ added: 1, similar: 1 });
    // Its contacts told the writer of the first one: it may be somebody else.
    await ingest(b, place, [item(`${TEXT}. +373 69 123 456`)], NOW);
    expect(await ingest(b, place, signed(), NOW)).toMatchObject({ added: 1, similar: 1 });
  });

  it('does not repeat an expired first one', async () => {
    await ingest(a, place, [item(TEXT, { authorKey: 'tg:1' })], NOW);
    const result = await ingest(a, place, [item(TEXT, { authorKey: 'tg:1' })], NOW + ITEM_TTL_MS);
    expect(result).toMatchObject({ added: 1, repeats: 0, similar: 0 });
    expect((await items(a))[1]).toMatchObject({ sameAsId: null, text: TEXT });
  });

  it('catches a repeat inside one batch', async () => {
    const result = await ingest(a, place, [item(TEXT), item(TEXT)], NOW);
    expect(result).toMatchObject({ received: 2, added: 1, repeats: 1 });
    const [first, repeat] = await items(a);
    expect(repeat.sameAsId).toBe(first.id);
  });
});

describe('ingest: one caption under different links', () => {
  const caption = (links: string) => item(`Новая вакансия, подробности по ссылке ${links}`, { authorKey: 'tg:1' });
  const PAGE = 'https://999.md/ru/1';
  const OTHER_PAGE = 'https://999.md/ru/2';

  it('is another advert of the same author, marked as similar', async () => {
    const both = await ingest(a, place, [caption(PAGE), caption(OTHER_PAGE)], NOW);
    expect(both).toMatchObject({ added: 2, repeats: 0, similar: 1 });
    const later = await ingest(a, place, [caption('https://999.md/ru/3'), caption(OTHER_PAGE)], NOW);
    expect(later).toMatchObject({ added: 1, repeats: 1, similar: 1 });
    const rows = await items(a);
    expect(rows.map((row) => row.similar)).toEqual([true, true, true, false]);
    expect(rows[3].sameAsId).toBe(rows[1].id);
  });

  it('is a repeat under the same link, or without one', async () => {
    await ingest(a, place, [caption(PAGE)], NOW);
    for (const link of [PAGE, '']) {
      expect(await ingest(a, place, [caption(link)], NOW), link).toMatchObject({ added: 0, repeats: 1 });
    }
  });

  it('is another advert however long the text is', async () => {
    const words = `${TEXT}. ${'Две комнаты, ремонт, мебель. '.repeat(8)}`;
    const full = (link: string) => item(words + link, { authorKey: 'tg:1' });
    await ingest(a, place, [full(PAGE)], NOW);
    expect(await ingest(a, place, [full(OTHER_PAGE)], NOW)).toMatchObject({ added: 1, repeats: 0, similar: 1 });
    expect(await ingest(a, place, [full(PAGE)], NOW)).toMatchObject({ added: 0, repeats: 1 });
  });
});

describe('ingest: a batch', () => {
  /** `count` adverts of one writer, all with different words. */
  const adverts = (count: number, authorKey: string, from = 0) =>
    Array.from({ length: count }, (_, i) => item(`${TEXT} номер ${from + i}`, { authorKey }));

  it('of 200 adverts takes at most 20 trips to the database, whatever is in it', async () => {
    await ingest(a, place, adverts(50, 'tg:1'), NOW);
    await setItem(a, { screenState: 'done' });
    await addRequest(a);
    const batch = [
      // repeats of the stored ones, the same texts from somebody else, new ones, repeats of the new ones
      ...adverts(50, 'tg:1'),
      ...adverts(50, 'tg:2'),
      ...adverts(50, 'tg:1', 50),
      ...adverts(50, 'tg:1', 50),
    ];
    const results: IngestResult[] = [];
    const trips = await roundTrips(async () => results.push(await ingest(a, elsewhere, batch, NOW)));
    expect(results).toEqual([
      expect.objectContaining({ received: 200, added: 100, repeats: 100, similar: 50, rescreened: 50 }),
    ]);
    expect((await items(a)).filter((row) => row.similar)).toHaveLength(100);
    expect((await items(a)).filter((row) => row.screenState === 'waiting')).toHaveLength(150);
    expect(trips).toBeGreaterThan(0);
    expect(trips).toBeLessThanOrEqual(20);
  });

  it('numbers the new adverts in the order they came', async () => {
    const batch = adverts(120, 'tg:1');
    await ingest(a, place, batch, NOW);
    expect((await items(a)).map((row) => row.externalId)).toEqual(batch.map((one) => one.externalId));
  });

  it('ties every repeat to its own first one, stored earlier or new', async () => {
    await ingest(a, place, adverts(60, 'tg:1'), NOW);
    // each new advert is followed by its repeat
    const pairs = adverts(60, 'tg:1', 60).flatMap((one) => [one, item(one.text, { authorKey: 'tg:1' })]);
    const result = await ingest(a, place, [...adverts(60, 'tg:1'), ...pairs], NOW);
    expect(result).toMatchObject({ added: 60, repeats: 120, similar: 0 });
    const rows = await items(a);
    const byText = new Map(rows.filter((row) => row.text !== null).map((row) => [row.textHash, row.id]));
    expect(byText.size).toBe(120);
    const repeats = rows.filter((row) => row.text === null);
    expect(repeats).toHaveLength(120);
    for (const repeat of repeats) {
      expect(repeat.sameAsId).toBe(byText.get(repeat.textHash));
      expect(repeat.id).toBeGreaterThan(repeat.sameAsId ?? Infinity);
    }
  });

  it('marks the same text from two writers as similar, on both', async () => {
    const result = await ingest(a, place, [...adverts(1, 'tg:1'), ...adverts(1, 'tg:2')], NOW);
    expect(result).toMatchObject({ added: 2, repeats: 0, similar: 1 });
    expect((await items(a)).map((row) => row.similar)).toEqual([true, true]);
  });
});

describe('ingest: adverts taken in earlier', () => {
  it('skips a known externalId silently', async () => {
    const one: IngestItem = { externalId: 'm1', text: TEXT };
    await ingest(a, place, [one], NOW);
    const before = await daily(a);
    expect(await ingest(a, place, [one], NOW)).toMatchObject({ received: 1, added: 0, repeats: 0, known: 1 });
    expect(await items(a)).toHaveLength(1);
    expect(await daily(a)).toEqual(before);
  });

  it('skips the second item of a batch with the same externalId', async () => {
    const one: IngestItem = { externalId: 'm1', text: TEXT };
    expect(await ingest(a, place, [one, one], NOW)).toMatchObject({ added: 1, repeats: 0, known: 1 });
  });

  it('takes the second item with the same externalId when the first one was dropped', async () => {
    const batch: IngestItem[] = [
      { externalId: 'm1', text: 'мало' },
      { externalId: 'm1', text: TEXT },
    ];
    expect(await ingest(a, place, batch, NOW)).toMatchObject({ added: 1, dropped: 1, known: 0 });
  });

  it('counts a known externalId as known even when its new text is junk', async () => {
    await ingest(a, place, [{ externalId: 'm1', text: TEXT }], NOW);
    expect(await ingest(a, place, [{ externalId: 'm1', text: 'мало' }], NOW)).toMatchObject({ dropped: 0, known: 1 });
  });

  it('knows ids of a batch larger than one query takes', async () => {
    const batch = Array.from({ length: 501 }, (_, i) => ({ externalId: `m${i}`, text: `${TEXT} номер ${i}` }));
    await ingest(a, place, batch, NOW);
    expect(await ingest(a, place, batch, NOW)).toMatchObject({ added: 0, known: 501 });
  });

  it('counts the same externalId of another source as new', async () => {
    await ingest(a, place, [{ externalId: 'm1', text: TEXT }], NOW);
    expect(await ingest(a, elsewhere, [{ externalId: 'm1', text: TEXT }], NOW)).toMatchObject({ added: 1, known: 0 });
  });
});

describe('ingest: what a person would not see as it is', () => {
  it('keeps the lines that other programs break, and knows the repeat with the usual break', async () => {
    const lines = ['тел. 069123456', '2 комнаты в центре, недорого'];
    await ingest(a, place, [item(lines.join('\u000B'))], NOW);
    const [stored] = await items(a);
    expect(stored).toMatchObject({ text: lines.join('\n'), contactsHash: contactsHash('069123456') });
    const result = await ingest(a, place, [item(lines.join('\n'))], NOW);
    expect(result).toMatchObject({ added: 0, repeats: 1, similar: 0 });
  });

  it('drops an advert of the blank signs of Braille as empty', async () => {
    const result = await ingest(a, place, [item('\u2800'.repeat(20))], NOW);
    expect(result).toMatchObject({ added: 0, dropped: 1 });
  });

  it('does not keep the distance that hides the end of an advert', async () => {
    const end = 'Звонить вечером';
    const result = await ingest(a, place, [item(`${TEXT}${'\n'.repeat(MAX_TEXT_LENGTH)}${end}`)], NOW);
    expect(result).toMatchObject({ added: 1, cut: 0 });
    expect((await items(a))[0].text).toBe(`${TEXT}\n\n${end}`);
    const again = await ingest(a, place, [item(`${TEXT}\n\n${end}`)], NOW);
    expect(again).toMatchObject({ added: 0, repeats: 1, similar: 0 });
  });

  it('keeps two columns of numbers apart, and knows the repeat written with one space', async () => {
    await ingest(a, place, [item(`${TEXT}\nКомнат и цена: 2          300 €`)], NOW);
    expect((await items(a))[0].text).toBe(`${TEXT}\nКомнат и цена: 2   300 €`);
    const result = await ingest(a, place, [item(`${TEXT}\nКомнат и цена: 2 300 €`)], NOW);
    expect(result).toMatchObject({ added: 0, repeats: 1, similar: 0 });
  });
});

describe('ingest: long texts', () => {
  it('cuts a long advert between words, and knows it when it comes again', async () => {
    // The limit falls inside the phone, and what is left of the number would pass for another one.
    const words = 'а'.repeat(MAX_TEXT_LENGTH - 11);
    const advert = () => item(`${words} +37369123456`);
    expect(await ingest(a, place, [advert()], NOW)).toMatchObject({ added: 1, cut: 1 });
    expect((await items(a))[0]).toMatchObject({
      text: words,
      folded: foldText(words),
      textHash: textHash(words),
      contactsHash: null,
    });
    expect(await ingest(a, place, [advert()], NOW)).toMatchObject({ added: 0, repeats: 1, similar: 0, cut: 0 });
  });

  it('cuts a word longer than the limit at the limit', async () => {
    const result = await ingest(a, place, [item('а'.repeat(MAX_TEXT_LENGTH + 10))], NOW);
    expect(result).toMatchObject({ added: 1, cut: 1 });
    expect((await items(a))[0].text).toBe('а'.repeat(MAX_TEXT_LENGTH));
  });

  it('does not leave a part of a sign', async () => {
    for (const sign of ['😀', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}']) {
      const head = 'а'.repeat(MAX_TEXT_LENGTH - sign.length + 1);
      await ingest(a, place, [item(`${head}${sign} хвост`)], NOW);
      expect((await items(a)).at(-1)?.text, sign).toBe(head);
    }
  });

  it('drops an advert of one sign longer than the limit: nothing is left of it', async () => {
    const result = await ingest(a, place, [item(`а${'\u0301'.repeat(MAX_TEXT_LENGTH)}`)], NOW);
    expect(result).toMatchObject({ added: 0, dropped: 1, cut: 0 });
    expect(await items(a)).toEqual([]);
  });

  it('cuts a long name in the same way', async () => {
    const head = 'я'.repeat(AUTHOR_NAME_MAX - 1);
    const names = [`${head}😀 хвост`, `${head} Петров`, `${head.slice(3)} Петров`];
    const adverts = names.map((authorName, i) => item(`${TEXT} номер ${i}`, { authorName }));
    await ingest(a, place, adverts, NOW);
    expect((await items(a)).map((row) => row.authorName)).toEqual([head, head, head.slice(3)]);
  });
});

describe('ingest: sources', () => {
  it('keeps one row per place, with the newest title and link', async () => {
    const first = await ingest(a, { ...place, url: 'https://t.me/group' }, [], NOW);
    expect(first).toEqual({
      sourceId: first.sourceId,
      received: 0,
      added: 0,
      repeats: 0,
      dropped: 0,
      similar: 0,
      cut: 0,
      known: 0,
      rescreened: 0,
    });
    const second = await ingest(a, { ...place, title: 'Renamed' }, [], NOW + 1);
    expect(second.sourceId).toBe(first.sourceId);
    expect(await sources(a)).toEqual([
      expect.objectContaining({ title: 'Renamed', url: 'https://t.me/group', createdAt: NOW }),
    ]);
    expect(await daily(a)).toEqual([]);

    await ingest(a, { ...place, url: 'ftp://x' }, [], NOW);
    expect((await sources(a))[0].url).toBeNull();
  });
});

describe('ingest: daily counts', () => {
  it('adds up what came, repeats and dropped', async () => {
    const { sourceId } = await ingest(a, place, [item(TEXT), item(TEXT), item('мало')], NOW);
    await ingest(a, place, [item(`${TEXT} ещё`)], NOW + 1000);
    expect(await daily(a)).toEqual([
      expect.objectContaining({ day: utcDay(NOW), sourceId, received: 4, repeats: 1, dropped: 1 }),
    ]);
  });
});

describe('ingest: the first one goes back to the screen', () => {
  async function repeatAfter(set: { screenState: SearchQueueState; seenBy?: number[] }) {
    await setItem(a, set);
    await ingest(a, place, [item(TEXT, { authorKey: 'tg:1' })], NOW);
    return (await items(a))[0];
  }

  beforeEach(async () => {
    await ingest(a, place, [item(TEXT, { authorKey: 'tg:1' })], NOW);
  });

  it('when a live request has not seen it', async () => {
    const seen = await addRequest(a);
    await addRequest(a);
    expect(await repeatAfter({ screenState: 'done', seenBy: [seen] })).toMatchObject({
      screenState: 'waiting',
      attempts: 0,
      claimToken: null,
      claimUntil: null,
      seenBy: [seen],
    });
  });

  it('not when every live request has seen it; paused and foreign ones do not count', async () => {
    const seen = await addRequest(a);
    await addRequest(a, 'paused');
    await addRequest(a, 'archived');
    await addRequest(b);
    expect(await repeatAfter({ screenState: 'done', seenBy: [seen] })).toMatchObject({
      screenState: 'done',
      attempts: 2,
    });
  });

  it('leaves a row in another state alone', async () => {
    await addRequest(a);
    for (const screenState of ['waiting', 'taken', 'error'] as const) {
      expect(await repeatAfter({ screenState })).toMatchObject({ screenState, attempts: 2, claimToken: 'token' });
    }
  });

  it('and is counted once, unless it is waiting already', async () => {
    const adverts = (...words: string[]) => words.map((word) => item(`${TEXT}${word}`, { authorKey: 'tg:1' }));
    const seen = await addRequest(a);
    await ingest(a, place, adverts(' два'), NOW);
    await setItem(a, { screenState: 'done', seenBy: [seen] });
    expect(await ingest(a, place, adverts('', ' два'), NOW)).toMatchObject({ repeats: 2, rescreened: 0 });

    await addRequest(a);
    await ingest(a, place, adverts(' три'), NOW);
    const all = () => adverts('', ' два', ' два', ' три');
    expect(await ingest(a, place, all(), NOW)).toMatchObject({ added: 0, repeats: 4, rescreened: 2 });
    expect((await items(a)).filter((row) => row.screenState === 'waiting')).toHaveLength(3);
    expect(await ingest(a, place, all(), NOW)).toMatchObject({ added: 0, repeats: 4, rescreened: 0 });
  });
});

describe('ingest: the time of the first one', () => {
  const LATER = NOW + ITEM_TTL_MS;
  const again = () => item(TEXT, { authorKey: 'tg:1' });

  /** A finding of the room made from an advert of room A. */
  async function addMatch(db: Db, expiresAt: number | null, index = 0): Promise<void> {
    const requestId = await addRequest(db);
    const itemId = (await items(a))[index].id;
    await db
      .insert(searchMatches)
      .values({ roomId: db.roomId, requestId, itemId, reason: 'screen', createdAt: NOW, expiresAt });
  }

  beforeEach(async () => {
    await ingest(a, place, [again()], NOW);
  });

  it('is not prolonged by a repeat while it lasts', async () => {
    await addMatch(a, null);
    expect(await ingest(a, place, [again()], LATER - 1)).toMatchObject({ added: 0, repeats: 1 });
    expect((await items(a))[0].expiresAt).toBe(LATER);
  });

  it('starts anew with a repeat when it is up but a finding is still kept', async () => {
    for (const [i, expiresAt] of [LATER + 1, null].entries()) {
      const now = LATER + i * ITEM_TTL_MS;
      await addMatch(a, expiresAt);
      expect(await ingest(a, place, [again()], now)).toMatchObject({ added: 0, repeats: 1, similar: 0 });
      const rows = await items(a);
      expect(rows[0].expiresAt).toBe(now + ITEM_TTL_MS);
      expect(rows.at(-1)?.sameAsId).toBe(rows[0].id);
    }
  });

  it('starts anew without a new screen when every live request has seen the advert', async () => {
    await addMatch(a, null);
    const seenBy = (await a.select().from(searchRequests).where(eq(searchRequests.roomId, a.roomId))).map((r) => r.id);
    await setItem(a, { screenState: 'done', seenBy });
    await ingest(a, place, [again()], LATER);
    expect((await items(a))[0]).toMatchObject({ screenState: 'done', expiresAt: LATER + ITEM_TTL_MS });
    await addRequest(a);
    await ingest(a, place, [again()], LATER + ITEM_TTL_MS);
    expect((await items(a))[0]).toMatchObject({ screenState: 'waiting', expiresAt: LATER + 2 * ITEM_TTL_MS });
  });

  it('is up when its only findings are expired, of another room or of another advert', async () => {
    await ingest(a, place, [item(`${TEXT} два`)], NOW);
    await addMatch(a, LATER);
    await addMatch(b, null);
    await addMatch(a, null, 1);
    expect(await ingest(a, place, [again()], LATER)).toMatchObject({ added: 1, repeats: 0, similar: 0 });
    const [first, , second] = await items(a);
    expect(first).toMatchObject({ expiresAt: LATER, similar: false });
    expect(second).toMatchObject({ sameAsId: null, similar: false, text: TEXT });
  });

  it('is not touched by the same text from somebody else', async () => {
    await addMatch(a, null);
    const result = await ingest(a, place, [item(TEXT, { authorKey: 'tg:2' })], LATER);
    expect(result).toMatchObject({ added: 1, repeats: 0, similar: 1 });
    expect((await items(a))[0]).toMatchObject({ similar: true, expiresAt: LATER });
  });
});

describe('ingest: rooms', () => {
  it('does not see the adverts of another room', async () => {
    const one: IngestItem = { externalId: 'm1', text: `${TEXT}. ${PHONE}`, authorKey: 'tg:1' };
    await ingest(a, place, [one], NOW);
    const before = [await items(a), await sources(a), await daily(a)];
    const result = await ingest(b, { ...place, title: 'B group' }, [one], NOW);
    expect(result).toMatchObject({ added: 1, repeats: 0, similar: 0, known: 0 });
    expect([await items(a), await sources(a), await daily(a)]).toEqual(before);
    expect((await items(b))[0]).toMatchObject({ sameAsId: null, similar: false });
  });
});

describe('ingestPasted', () => {
  const chat = (day: string) =>
    [
      `${TEXT} без имени`,
      `[${day} 06:35] Мария Попа: ${TEXT} один`,
      `[${day} 06:36] Ion Rusu: ${TEXT} два`,
      `[${day} 06:37] —: ${TEXT} три`,
    ].join('\n');
  const writers = async () => (await items(a)).map((row) => [row.authorName, row.authorKey]);

  it('gives each message of a copied chat its own writer', async () => {
    expect(await ingestPasted(a, { text: chat('29.12.2026') }, NOW)).toMatchObject({ received: 4, added: 4 });
    expect(await writers()).toEqual([
      [null, null],
      ['Мария Попа', `manual:${foldText('Мария Попа')}`],
      ['Ion Rusu', 'manual:ion rusu'],
      [null, null],
    ]);
    expect((await items(a))[1].text).toBe(`${TEXT} один`);
  });

  it('knows the same chat pasted again, with other times in the headers', async () => {
    await ingestPasted(a, { text: chat('29.12.2026') }, NOW);
    expect(await ingestPasted(a, { text: chat('30.12.2026') }, NOW)).toMatchObject({ added: 0, repeats: 4 });
  });

  it('knows the same chat copied by another program and in another language', async () => {
    const COOK = 'Ищу работу поваром, опыт пять лет, готова к сменам.';
    const FLAT = `${TEXT}. ${PHONE}`;
    const inline = (stamp: string, mark: string) =>
      `[${stamp}] Мария: ${COOK}\n[${stamp}] Ион: ${mark}${FLAT}\n[${stamp}] Ион: ${mark}`.trim();
    await ingestPasted(a, { text: inline('29.12.2026 07:16', '[ Фото ]\n') }, NOW);
    expect(await writers()).toEqual([
      ['Мария', 'manual:мария'],
      ['Ион', 'manual:ион'],
    ]);
    // A mark stays in the text: it tells that there was a picture.
    expect((await items(a))[1].text).toBe(`[ Фото ]\n${FLAT}\n[ Фото ]`);
    for (const again of [
      inline('29.12.2026, 07:16', '[ Fotografie ]\n'),
      inline('29/12/2026 07:16', '[ Photo ]\n'),
      inline('12/29/26 7:16\u202FAM', ''),
      inline('07:16, 29.12.2026', ''),
      `Мария, [29.12.2026 07:16]\n${COOK}\n\nИон, [29.12.2026 07:18]\n${FLAT}`,
    ]) {
      expect(await ingestPasted(a, { text: again }, NOW), again).toMatchObject({ added: 0, repeats: 2, dropped: 0 });
    }
  });

  it('keeps the adverts of one channel apart by their phones', async () => {
    const post = (text: string) => `[29.12.2026 07:16] Работа Кишинёв: ${text}`;
    const text = ['069111111', '079222222', '068333333'].map((phone) => post(`Требуется продавец. Тел. ${phone}`));
    const result = await ingestPasted(a, { text: text.join('\n') }, NOW);
    expect(result).toMatchObject({ received: 3, added: 3, repeats: 0, similar: 2 });
    expect(await ingestPasted(a, { text: text.join('\n') }, NOW)).toMatchObject({ added: 0, repeats: 3 });
  });

  it('stores a message with unclear phones as one advert, with the lines between its texts', async () => {
    const shares = ['Тел. 069111111', `${TEXT} один`, 'Тел. 079222222', `${TEXT} два`];
    const paste = (line: string) =>
      `[29.12.2026 07:16] Ана: ${shares.join(`\n${line}\n`)}\n[29.12.2026 07:18] Ион: ${TEXT} три`;
    const result = await ingestPasted(a, { text: paste('————————') }, NOW);
    expect(result).toMatchObject({ received: 2, added: 2, dropped: 0, cut: 0 });
    expect((await items(a)).map((row) => row.text)).toEqual([shares.join('\n————\n'), `${TEXT} три`]);
    expect(await writers()).toEqual([
      ['Ана', 'manual:ана'],
      ['Ион', 'manual:ион'],
    ]);
    expect(await ingestPasted(a, { text: paste('-----') }, NOW)).toMatchObject({ added: 0, repeats: 2 });
  });

  it('knows an advert pasted alone and then with the whole chat, and the other way round', async () => {
    const whole = `[29.12.2026 07:16] Мария: ${TEXT} один\n[29.12.2026 07:18] Ион: ${TEXT} два`;
    await ingestPasted(a, { text: `${TEXT} один` }, NOW);
    expect(await ingestPasted(a, { text: whole }, NOW)).toMatchObject({ added: 1, repeats: 1, similar: 0 });
    expect(await ingestPasted(a, { text: `${TEXT} два` }, NOW)).toMatchObject({ added: 0, repeats: 1 });
  });

  it('does not take the words an answer quotes for those of its writer', async () => {
    const answer = (words: string) => `[29.12.2026 07:18] Ион в ответ Мария:\n> ${TEXT} один\n${words}`;
    await ingestPasted(a, { text: `[29.12.2026 07:16] Ион: ${TEXT} два` }, NOW);
    expect(await ingestPasted(a, { text: answer('Позвоните мне') }, NOW)).toMatchObject({ added: 0, dropped: 1 });
    expect(await ingestPasted(a, { text: answer(`${TEXT} два`) }, NOW)).toMatchObject({ added: 0, repeats: 1 });
    expect(await writers()).toEqual(Array(2).fill(['Ион', 'manual:ион']));
  });

  it('drops a message with nothing but the mark of a file', async () => {
    const text = `[29.12.2026 07:16] Мария: ${TEXT}\n[29.12.2026 07:18] Пётр: [ Файл : Резюме_Петров_Пётр_2026.pdf ]`;
    expect(await ingestPasted(a, { text }, NOW)).toMatchObject({ received: 2, added: 1, dropped: 1 });
  });

  it('gives the name of the field only to the parts that name nobody', async () => {
    await ingestPasted(a, { text: chat('29.12.2026'), authorName: 'Анна' }, NOW);
    // Several parts: the name of the field is the chat's and tells no writer.
    expect((await writers()).map(([name, key]) => [name, key === null])).toEqual([
      ['Анна', true],
      ['Мария Попа', false],
      ['Ion Rusu', false],
      ['Анна', true],
    ]);
  });

  it('refuses an empty paste', async () => {
    for (const text of ['', '  \n ', '---\n———\n']) {
      expect(await failure(ingestPasted(a, { text }, NOW))).toEqual({ key: 'search.errors.pasteEmpty', field: 'text' });
    }
    expect(await sources(a)).toEqual([]);
  });

  it('refuses too many adverts at once and takes the most allowed', async () => {
    const paste = (n: number) => Array.from({ length: n }, (_, i) => `${TEXT} номер ${i}`).join('\n---\n');
    expect(await failure(ingestPasted(a, { text: paste(MAX_PASTE_ITEMS + 1) }, NOW))).toEqual({
      key: 'search.errors.tooManyItems',
      field: 'text',
    });
    expect(await items(a)).toEqual([]);
    expect(await ingestPasted(a, { text: paste(MAX_PASTE_ITEMS) }, NOW)).toMatchObject({ added: MAX_PASTE_ITEMS });
  });

  it('makes a manual source out of the title', async () => {
    await ingestPasted(a, { text: TEXT, sourceTitle: ' Жильё  Кишинёв ', sourceUrl: 'https://t.me/g' }, NOW);
    await ingestPasted(a, { text: TEXT, sourceTitle: 'жилье кишинев' }, NOW);
    expect(await sources(a)).toEqual([
      expect.objectContaining({
        kind: 'manual',
        externalId: foldText('Жильё  Кишинёв'),
        title: 'жилье кишинев',
        url: 'https://t.me/g',
      }),
    ]);
  });

  it('has a source for a paste without a title, and no author without a name', async () => {
    await ingestPasted(a, { text: TEXT, authorName: '  ' }, NOW);
    expect(await sources(a)).toEqual([expect.objectContaining({ externalId: '-', title: '', url: null })]);
    expect((await items(a))[0]).toMatchObject({ authorName: null, authorKey: null, url: null, postedAt: null });
  });

  it('keeps the link of a paste without a title with each of its adverts', async () => {
    await ingestPasted(a, { text: `${TEXT} один\n---\n${TEXT} два`, sourceUrl: 'https://t.me/a' }, NOW);
    await ingestPasted(a, { text: `${TEXT} три`, sourceUrl: 'https://t.me/b' }, NOW);
    expect((await items(a)).map((row) => row.url)).toEqual(['https://t.me/a', 'https://t.me/a', 'https://t.me/b']);
    expect(await sources(a)).toEqual([expect.objectContaining({ externalId: '-', url: null })]);
  });

  it('keeps the link of a paste with a title with the source alone', async () => {
    await ingestPasted(a, { text: TEXT, sourceTitle: 'Группа', sourceUrl: 'https://t.me/g' }, NOW);
    expect(await sources(a)).toEqual([expect.objectContaining({ url: 'https://t.me/g' })]);
    expect((await items(a))[0].url).toBeNull();
  });

  it('takes a title of one dash for none', async () => {
    await ingestPasted(a, { text: `${TEXT} один` }, NOW);
    await ingestPasted(a, { text: `${TEXT} два`, sourceTitle: '—', sourceUrl: 'https://t.me/dash' }, NOW);
    expect(await sources(a)).toEqual([expect.objectContaining({ externalId: '-', title: '', url: null })]);
    expect((await items(a)).map((row) => row.url)).toEqual([null, 'https://t.me/dash']);
  });

  it('takes a name of one dash for none: another phone makes another advert', async () => {
    for (const [i, dash] of ['—', '-', '–'].entries()) {
      const words = `Ищу работу водителем, категория С, вариант ${'абв'[i]}. Тел. `;
      await ingestPasted(a, { text: `${words}069111111`, authorName: dash }, NOW);
      const result = await ingestPasted(a, { text: `${words}069222222`, authorName: ` ${dash} ` }, NOW);
      expect(result, dash).toMatchObject({ added: 1, repeats: 0 });
    }
    expect((await items(a)).map((row) => [row.authorName, row.authorKey])).toEqual(Array(6).fill([null, null]));
  });

  it('keeps a title with a dash inside as its own source, with the link', async () => {
    await ingestPasted(a, { text: TEXT, sourceTitle: 'Работа — Кишинёв', sourceUrl: 'https://t.me/g' }, NOW);
    expect(await sources(a)).toEqual([
      expect.objectContaining({
        externalId: foldText('Работа — Кишинёв'),
        title: 'Работа — Кишинёв',
        url: 'https://t.me/g',
      }),
    ]);
    expect((await items(a))[0].url).toBeNull();
  });

  it('takes a name and a title of unseen signs alone for none', async () => {
    const unseen = ' \u3164\u202E\u0007 ';
    await ingestPasted(a, { text: TEXT, authorName: unseen, sourceTitle: unseen }, NOW);
    expect(await sources(a)).toEqual([expect.objectContaining({ externalId: '-', title: '' })]);
    expect((await items(a))[0]).toMatchObject({ authorName: null, authorKey: null });
  });

  it('does not take the name over several adverts for their writer', async () => {
    const advert = 'Ищу работу водителем, категория С. Тел. ';
    const text = `${advert}069111111\n---\n${advert}069222222`;
    const result = await ingestPasted(a, { text, authorName: 'Чат водителей' }, NOW);
    expect(result).toMatchObject({ added: 2, repeats: 0, similar: 1 });
    expect((await items(a)).map((row) => [row.authorName, row.authorKey])).toEqual([
      ['Чат водителей', null],
      ['Чат водителей', null],
    ]);
  });

  it('knows the author by the folded name: the same text again is a repeat', async () => {
    await ingestPasted(a, { text: TEXT, authorName: ' Пётр ', sourceTitle: 'Один' }, NOW);
    const result = await ingestPasted(a, { text: TEXT, authorName: 'петр', sourceTitle: 'Два' }, NOW);
    expect(result).toMatchObject({ added: 0, repeats: 1, known: 0 });
    const [first, repeat] = await items(a);
    expect(first).toMatchObject({ authorName: 'Пётр', authorKey: 'manual:петр' });
    expect(repeat.sameAsId).toBe(first.id);
    expect(repeat.externalId).not.toBe(first.externalId);
  });

  it('takes the same words of one author for a new advert when the pay after the schedule is another', async () => {
    for (const pay of ['1500-2000', '2000-2500']) {
      const text = `Требуется водитель кат. С, график 5/2 ${pay} евро`;
      const result = await ingestPasted(a, { text, authorName: 'Иван' }, NOW);
      expect(result, pay).toMatchObject({ added: 1, repeats: 0 });
    }
  });

  it('does the same for one phone without an author', async () => {
    for (const pay of ['12000-15000', '13000-15000']) {
      const text = `Продавец, график 2/2 ${pay} лей, тел. 069123456`;
      expect(await ingestPasted(a, { text }, NOW), pay).toMatchObject({ added: 1, repeats: 0 });
    }
  });
});
