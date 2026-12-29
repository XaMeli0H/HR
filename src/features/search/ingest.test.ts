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
import { ingest, ingestPasted, splitPasted, type IngestItem, type IngestPlace, type IngestResult } from './ingest';
import { PASTE_TEXT_MAX } from './pasteSchema';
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
    const text = `${TEXT} \u{1F468}\u200D\u{1F469}\u200D\u{1F467} \u2764\uFE0F \u0646\u200C\u0647`;
    await ingest(a, place, [item(text)], NOW);
    expect((await items(a))[0].text).toBe(text);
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
    const two = () => [
      item(`${TEXT}. +373 69 123 456`, { authorKey: 'tg:1' }),
      item(`${TEXT}. +373 79 000 111`, { authorKey: 'tg:2' }),
    ];
    // the phone of the first one from the writer of the second
    const both = () => item(`${TEXT}. +373 69 123 456`, { authorKey: 'tg:2' });
    await ingest(a, place, two(), NOW);
    await ingest(a, place, [both()], NOW);
    await ingest(b, place, [...two(), both()], NOW);
    for (const db of [a, b]) {
      const [first, , repeat] = await items(db);
      expect(repeat.sameAsId).toBe(first.id);
    }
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

  it('is a repeat when a page is the same, or one of the two leads to no page', async () => {
    await ingest(a, place, [caption(PAGE)], NOW);
    for (const links of [PAGE, `${OTHER_PAGE} ${PAGE}`, '', 'https://t.me/ivan', '+373 69 123 456']) {
      expect(await ingest(a, place, [caption(links)], NOW), links).toMatchObject({ added: 0, repeats: 1 });
    }
  });

  it('does not make a full text another advert', async () => {
    const words = `${TEXT}. ${'Две комнаты, ремонт, мебель. '.repeat(8)}`;
    const full = (link: string) => item(words + link, { authorKey: 'tg:1' });
    await ingest(a, place, [full(PAGE)], NOW);
    expect(await ingest(a, place, [full(OTHER_PAGE)], NOW)).toMatchObject({ added: 0, repeats: 1 });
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
    expect(results).toEqual([expect.objectContaining({ received: 200, added: 100, repeats: 100, similar: 50 })]);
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

describe('ingest: long texts', () => {
  it('cuts a long advert to the limit', async () => {
    const result = await ingest(a, place, [item('а'.repeat(MAX_TEXT_LENGTH + 10))], NOW);
    expect(result).toMatchObject({ added: 1, cut: 1 });
    expect((await items(a))[0].text).toBe('а'.repeat(MAX_TEXT_LENGTH));
  });

  it('does not leave half of a surrogate pair', async () => {
    const head = 'а'.repeat(MAX_TEXT_LENGTH - 1);
    await ingest(a, place, [item(`${head}😀 хвост`)], NOW);
    expect((await items(a))[0].text).toBe(head);
  });

  it('does not leave half of a surrogate pair in a long name either', async () => {
    const head = 'я'.repeat(AUTHOR_NAME_MAX - 1);
    await ingest(a, place, [item(TEXT, { authorName: `${head}😀 хвост` })], NOW);
    expect((await items(a))[0].authorName).toBe(head);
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

describe('splitPasted', () => {
  it('splits at lines of three or more hyphens or dashes', () => {
    expect(splitPasted('один\n---\nдва\r\n — — — \r\nтри\n–––––\nчетыре\n-–—\nпять')).toEqual([
      'один',
      'два',
      'три',
      'четыре',
      'пять',
    ]);
  });

  it('does not split at two dashes or at dashes inside a line', () => {
    expect(splitPasted('один\n--\nдва --- три\n- - \nконец')).toEqual(['один\n--\nдва --- три\n- - \nконец']);
  });

  it('counts a long dash for the two hyphens a phone made it of', () => {
    expect(splitPasted('один\n—-\nдва\n——\nтри')).toEqual(['один', 'два', 'три']);
    expect(splitPasted('один\n—\nдва\n–-\nтри')).toEqual(['один\n—\nдва\n–-\nтри']);
  });

  it('knows every kind of line break, and joins the lines of a piece with the usual one', () => {
    for (const lineBreak of ['\r\n', '\n', '\r', '\u2028', '\u2029']) {
      const pasted = ['один', 'раз', '---', 'два'].join(lineBreak);
      expect(splitPasted(pasted), JSON.stringify(lineBreak)).toEqual(['один\nраз', 'два']);
    }
  });

  it('splits the largest paste fast, whatever is in it', () => {
    for (const part of ['\r', '\n', '\u2028', ' ', '\t\r', '-', '—', '- ', '- x', '---\n']) {
      const started = performance.now();
      splitPasted(part.repeat(PASTE_TEXT_MAX / part.length));
      expect(performance.now() - started, JSON.stringify(part)).toBeLessThan(500);
    }
  });

  it('drops empty pieces', () => {
    expect(splitPasted('---\n  один  \n---\n\n---\n')).toEqual(['один']);
    expect(splitPasted('  \n ')).toEqual([]);
  });
});

describe('ingestPasted', () => {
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
