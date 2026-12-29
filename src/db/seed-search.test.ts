import type { Client } from '@libsql/client';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { BaseDb, Db } from '@/db';
import {
  roomSettings,
  searchDailyRequests,
  searchDailySources,
  searchItems,
  searchMatches,
  searchUsage,
  users,
} from '@/db/schema';
import { seedSearch } from '@/db/seed-search';
import { ADVERTS, REQUESTS, SOURCES } from '@/db/seed-search-data';
import { cleanupSearch } from '@/features/search/cleanup';
import { DAY_MS } from '@/features/search/const';
import { findingCounts, listFindings, listNewFindings, listRejected, type Finding } from '@/features/search/findings';
import { excludeDoubt } from '@/features/search/findingsView';
import { queueState } from '@/features/search/queue';
import { countRecheck } from '@/features/search/recheck';
import { getRequest, listRequests } from '@/features/search/requests';
import { getSearchSettings } from '@/features/search/settings';
import { searchSpend, searchStats, sourceStats } from '@/features/search/stats';
import { FEW_RATINGS, shownWeeks } from '@/features/search/statsView';
import { utcDay, utcMonth } from '@/features/search/time';
import { decideVerdict, keepPresentContacts, quoteIsPresent } from '@/features/search/verdict';
import { addTestRoom, createBaseTestDb } from '@/test/db';

const NOW = Date.UTC(2026, 11, 29, 15);
// A Tuesday afternoon; a Sunday at the start of a month; a Monday before the working day.
const NOWS = [NOW, Date.UTC(2027, 0, 3, 5), Date.UTC(2027, 2, 15, 3)];

/**
 * Every finding people have rated, by weeks, the oldest first: words that only its advert has, the
 * rating, the verdict and the score. Written by hand: read from the result, they would agree with
 * a spoiled answer too.
 */
const RATED: [words: string, rating: 'good' | 'bad', verdict: 'fits' | 'maybe', score: number][] = [
  ['на месяц пока отпуск', 'bad', 'fits', 100],
  ['Народ, сварщик я', 'bad', 'fits', 70],
  ['am nevoie de работа', 'good', 'fits', 100],

  ['любая страна', 'bad', 'fits', 70],
  ['Am 10 ani de experiență', 'good', 'fits', 100],
  ['Снова ищу работу по специальности', 'good', 'fits', 100],
  ['что нибудь по металлу', 'good', 'maybe', 35],
  ['месяца через три', 'bad', 'fits', 100],
  ['Паспорта ЕС нет', 'bad', 'fits', 100],

  ['semiautomat si argon', 'good', 'fits', 100],
  ['Сварщик 5 разряда', 'good', 'fits', 100],
  ['с женой и двумя детьми', 'bad', 'fits', 100],
  ['Муж сварщик', 'good', 'fits', 100],
  ['avans la drum', 'bad', 'fits', 70],
  ['Mai putin de 25 euro', 'bad', 'fits', 100],

  ['пищевая нержавейка', 'good', 'fits', 100],
  ['только вахтой по 2 недели', 'bad', 'fits', 100],
  ['живу под Бельцами', 'good', 'fits', 100],
  ['Sunt sudor cu certificat', 'good', 'fits', 100],
  ['варю с 2015 года', 'good', 'fits', 100],
  ['Ищу работу в Гамбурге', 'bad', 'fits', 100],

  ['Ishu rabotu svarshikom', 'good', 'fits', 100],
  ['сварщик-монтажник', 'good', 'fits', 100],
  ['полуавтоматом не варил', 'bad', 'fits', 100],
  ['я и кум', 'good', 'fits', 100],
  ['Avans nu cer', 'good', 'fits', 100],
  ['Марцан', 'good', 'fits', 100],
  ['Нойкёльн', 'bad', 'fits', 70],
  ['Лихтенберг', 'bad', 'maybe', 47],

  ['кому нужен сварщик', 'good', 'fits', 100],
  ['Германия (любой город)', 'good', 'fits', 100],
  ['pentru fratele meu', 'good', 'fits', 100],
  ['ya svarshik 3 goda', 'good', 'maybe', 65],
  ['Трептов', 'good', 'fits', 100],
  ['в Рудове', 'bad', 'fits', 70],
  ['1050 € тёплая', 'good', 'fits', 70],
  ['1.190 € kalt', 'bad', 'maybe', 47],
  ['Schulzendorf', 'good', 'fits', 100],

  ['могу выехать через неделю', 'good', 'fits', 100],
  ['sudor cu 14 ani vechime', 'good', 'fits', 100],
];

async function seeded(now: number): Promise<{ base: BaseDb; db: Db; userId: number }> {
  const base = await createBaseTestDb();
  const db = await addTestRoom(base, 'Демо');
  const [user] = await base.insert(users).values({ login: 'host', name: 'Хост', passwordHash: 'x' }).returning();
  await seedSearch(db, user.id, now);
  return { base, db, userId: user.id };
}

async function findings(db: Db, now: number) {
  const everyPage = async (show: 'good' | 'bad' | 'hidden') => {
    const { rows, pageCount } = await listFindings(db, { show }, 1, now);
    const all = [...rows];
    for (let page = 2; page <= pageCount; page++) all.push(...(await listFindings(db, { show }, page, now)).rows);
    return all;
  };
  const fresh = (await listNewFindings(db, {}, null, now)).rows;
  const good = await everyPage('good');
  const bad = await everyPage('bad');
  const hidden = await everyPage('hidden');
  return { fresh, good, bad, hidden, all: [...fresh, ...good, ...bad, ...hidden] };
}

async function requestIds(db: Db) {
  const requests = await listRequests(db);
  const id = (title: string) => requests.find((r) => r.title === title)!.id;
  return { welders: id('Сварщики в Германию'), house: id('Дом рядом с Шёнефельдом'), sofa: id('Диван в Берлине бесплатно') };
}

/** How many of the offered as fitting people took, by full weeks, the oldest first. */
async function fullWeeks(db: Db, now: number): Promise<{ good: number; total: number }[]> {
  const weeks = shownWeeks((await searchStats(db, now)).weeks).reverse();
  // The last one is still going on.
  return weeks.slice(0, -1).map((w) => ({ good: w.fitsGood, total: w.fitsGood + w.fitsBad }));
}

const sumBy = <T>(rows: readonly T[], of: (row: T) => number) => rows.reduce((sum, row) => sum + of(row), 0);

describe('the adverts of the demo', () => {
  const reviewed = ADVERTS.flatMap(({ text, source, review }) => (review ? [{ text, source, review }] : []));
  const said = reviewed.flatMap(({ text, source, review }) =>
    Object.entries(review.answers).map(([condition, [answer, quote]]) => ({ text, source, condition, answer, quote })),
  );

  it('are quoted word for word', () => {
    // A wrong quote is no error to the program: it silently makes the answer «unknown».
    const misquoted = said.filter(({ text, source, quote }) => {
      const title = SOURCES.find((s) => s.key === source)!.title;
      return quote !== undefined && !quoteIsPresent(quote, [text, title]);
    });
    expect(misquoted).toEqual([]);
  });

  it('back every answer with their words, but for one suspicion', () => {
    const wordless = said.filter(({ answer, quote }) => (answer === 'unknown') !== (quote === undefined));
    expect(wordless.map(({ condition, answer }) => [condition, answer])).toEqual([['employer', 'yes']]);
  });

  it('answer all that their request asks, and nothing else', () => {
    for (const { text, review } of reviewed) {
      const { conditions, brief } = REQUESTS.find((r) => r.key === review.request)!;
      expect(Object.keys(review.answers), text).toEqual(conditions.map((c) => c.key));
      expect(Object.keys(review.facts ?? {}).filter((name) => !brief.extract.includes(name)), text).toEqual([]);
    }
    const rooms = reviewed.flatMap(({ review }) => review.facts?.['сколько комнат'] ?? []);
    expect(rooms).toHaveLength(7);
    for (const value of rooms) expect(value).toMatch(/комнат|dormitoare|Zimmer/);
  });

  it('are explained in one sentence each', () => {
    expect(reviewed.map(({ review }) => review.explanation).filter((line) => !/^[^.!?]+\.$/.test(line))).toEqual([]);
  });

  it('carry only phone numbers that nobody can have', () => {
    const numbers = ADVERTS.flatMap(({ text, source }) =>
      (text.match(/\+\d[\d ]*\d/g) ?? []).map((number) => ({ number, berlin: source === 'housing' || source === 'gifts' })),
    );
    // No Moldovan number has a zero after the country code; Germany keeps 030 23125 for films.
    const real = numbers.filter(({ number, berlin }) => !(berlin ? /^\+49 30 23125 0\d\d$/ : /^\+373 00 00\d \d{3}$/).test(number));
    expect(real).toEqual([]);
    expect(new Set(numbers.map(({ number }) => number)).size).toBe(numbers.length);
  });
});

describe.each(NOWS)('seedSearch at %i', (now) => {
  it('gives every screen what it is meant to show', async () => {
    const { db } = await seeded(now);
    const ids = await requestIds(db);
    const requests = await listRequests(db);
    expect(requests.map((r) => [r.kind, r.state]).sort()).toEqual([
      ['candidate', 'active'],
      ['other', 'active'],
      ['other', 'paused'],
    ]);

    const { fresh, good, bad, hidden } = await findings(db, now);
    const verdicts = (id: number) => fresh.filter((f) => f.request.id === id).map((f) => f.verdict).sort();
    expect(verdicts(ids.welders)).toEqual(['fits', 'fits', 'fits', 'maybe', 'maybe']);
    expect(verdicts(ids.house)).toEqual(['fits', 'fits', 'maybe']);
    expect(fresh).toHaveLength(8);
    // «Fits» first, the higher score first.
    const order = fresh.map((f) => [f.verdict === 'fits' ? 1 : 0, f.score!]);
    expect(order).toEqual([...order].sort((a, b) => b[0] - a[0] || b[1] - a[1]));
    expect(fresh.filter((f) => excludeDoubt(f.verdict, f.answers))).toHaveLength(1);
    for (const f of fresh) {
      expect(f.contacts.length).toBeGreaterThan(0);
      expect(f.facts.length).toBeGreaterThan(0);
    }
    expect(fresh.some((f) => f.otherSources === 1)).toBe(true);

    expect([good.length, bad.length, hidden.length]).toEqual([25, 15, 1]);
    expect(good.filter((f) => f.reason === 'manual')).toHaveLength(1);
    // Put away is a weak one, not a good one.
    expect(hidden[0].answers.find((a) => a.kind === 'plus')!.answer).toBe('no');
    const reasons = bad.map((f) => f.ratingReason ?? '');
    expect(new Set(reasons.filter(Boolean)).size).toBe(15);
    // Most are a few words, three or four say more.
    expect([3, 4]).toContain(reasons.filter((reason) => reason.length > 50).length);

    const counts = await findingCounts(db, now);
    expect(counts.get(ids.welders)).toEqual({ new: 5, good: 21, bad: 11, hidden: 1 });
    expect(counts.get(ids.house)).toEqual({ new: 3, good: 2, bad: 2, hidden: 0 });
    expect(counts.get(ids.sofa)).toEqual({ new: 0, good: 2, bad: 2, hidden: 0 });

    const rejected = await listRejected(db, {}, null, now);
    expect(rejected.total).toBe(9);
    expect(rejected.rows.filter((r) => r.reviews.length === 0)).toHaveLength(5);
    const reviewed = rejected.rows.filter((r) => r.reviews.length > 0);
    expect(reviewed).toHaveLength(4);
    expect(reviewed.every((r) => r.reviews.every((review) => review.explanation))).toBe(true);
  });

  it('gives what people have rated the verdict and the score it was written for', async () => {
    const { db } = await seeded(now);
    const { good, bad } = await findings(db, now);
    const rated = [...good, ...bad];
    expect(rated).toHaveLength(RATED.length);
    const found = RATED.map(([words]) => [
      words,
      ...rated.filter((f) => f.text.includes(words)).flatMap((f) => [f.rating, f.verdict, f.score]),
    ]);
    expect(found).toEqual(RATED);
  });

  it('shows totals of a working room', async () => {
    const { db } = await seeded(now);
    const stats = await searchStats(db, now);
    expect(stats.weeks).toHaveLength(8);
    expect(sumBy(stats.weeks, (w) => w.rescued)).toBe(1);
    for (const r of stats.requests) {
      expect(r.costMicroUsd).toBeGreaterThan(0);
      expect(r.fits + r.maybe + r.no).toBe(r.reviewed);
    }

    const sources = await sourceStats(db);
    expect(sources.map((s) => s.title).sort()).toEqual(['', 'Жильё: Берлин и пригороды', 'Отдам даром, Берлин', 'Работа в Европе | чат']);
    expect(sources.filter((s) => s.url?.startsWith('https://example.com/'))).toHaveLength(2);
    for (const s of sources) expect(s.received).toBeGreaterThan(0);
    expect(sumBy(sources, (s) => s.screenedOut)).toBeGreaterThan(sumBy(sources, (s) => s.received) / 2);
  });

  it('spends only on what it shows', async () => {
    const { db } = await seeded(now);
    const usage = await db.select().from(searchUsage).where(eq(searchUsage.roomId, db.roomId));
    const reviews = await db.select().from(searchDailyRequests).where(eq(searchDailyRequests.roomId, db.roomId));
    for (const row of usage) {
      expect(row.createdAt).toBeLessThanOrEqual(now);
      expect([utcDay(row.createdAt), utcMonth(row.createdAt)]).toEqual([row.day, row.month]);
      // As the program books it: only a detailed review is on a request's account.
      expect(row.requestId === null).toBe(row.step !== 'review');
    }

    const ofStep = (step: 'parse' | 'screen' | 'review') => usage.filter((row) => row.step === step);
    // One row for a request and a day, a cent or two for each advert.
    const reviewed = new Map<string, number>();
    const add = (key: string, n: number) => reviewed.set(key, (reviewed.get(key) ?? 0) + n);
    for (const row of reviews) add(`${row.day} ${row.requestId}`, row.reviewed);
    expect(ofStep('review').map((row) => `${row.day} ${row.requestId}`).sort()).toEqual([...reviewed.keys()].sort());
    for (const { id } of await listRequests(db)) {
      for (const month of new Set(ofStep('review').filter((row) => row.requestId === id).map((row) => row.month))) {
        const cost = sumBy(ofStep('review').filter((row) => row.requestId === id && row.month === month), (row) => row.costMicroUsd);
        const adverts = sumBy(reviews.filter((row) => row.requestId === id && row.day.startsWith(month)), (row) => row.reviewed);
        expect(cost / adverts, `${month} ${id}`).toBeGreaterThanOrEqual(10_000);
        expect(cost / adverts, `${month} ${id}`).toBeLessThanOrEqual(20_000);
      }
    }

    // Fractions of a cent for a day's quick screen.
    expect(new Set(ofStep('screen').map((row) => row.day)).size).toBe(ofStep('screen').length);
    for (const row of ofStep('screen')) expect(row.costMicroUsd).toBeLessThan(10_000);

    // About a cent for reading the text of a request, on the day it was made.
    const made = (await listRequests(db)).map((request) => utcDay(request.createdAt));
    expect(ofStep('parse').map((row) => row.day).sort()).toEqual(made.sort());
    for (const row of ofStep('parse')) expect(Math.abs(row.costMicroUsd - 10_000)).toBeLessThanOrEqual(5_000);
  });

  it('keeps the daily numbers exact and not below what the tables hold', async () => {
    const { db } = await seeded(now);
    const room = db.roomId;
    const items = await db.select().from(searchItems).where(eq(searchItems.roomId, room));
    const matches = await db.select().from(searchMatches).where(eq(searchMatches.roomId, room));
    const came = await db.select().from(searchDailySources).where(eq(searchDailySources.roomId, room));
    const reviews = await db.select().from(searchDailyRequests).where(eq(searchDailyRequests.roomId, room));
    const sourceOf = new Map(items.map((item) => [item.id, item.sourceId]));

    const perDay = new Map<string, number>();
    for (const row of came) {
      perDay.set(row.day, (perDay.get(row.day) ?? 0) + row.received);
      const here = items.filter((i) => i.sourceId === row.sourceId && utcDay(i.receivedAt) === row.day);
      expect(row.received).toBeGreaterThanOrEqual(here.length);
      expect(row.repeats).toBeGreaterThanOrEqual(here.filter((i) => i.sameAsId !== null).length);

      const reviewed = sumBy(reviews.filter((r) => r.day === row.day && r.sourceId === row.sourceId), (r) => r.reviewed);
      // One taken back by hand was screened out first and reviewed after: the program counts it twice.
      const byHand = matches.filter(
        (m) => m.reason === 'manual' && utcDay(m.reviewedAt!) === row.day && sourceOf.get(m.itemId) === row.sourceId,
      ).length;
      expect(row.repeats + row.dropped + row.screenedOut + reviewed - byHand, row.day).toBe(row.received);
    }
    for (const row of reviews) {
      expect(row.fits + row.maybe + row.no).toBe(row.reviewed);
      expect(came.some((r) => r.day === row.day && r.sourceId === row.sourceId)).toBe(true);
    }
    for (const item of items) expect(came.some((r) => r.sourceId === item.sourceId && r.day === utcDay(item.receivedAt))).toBe(true);
    for (const match of matches) {
      const day = utcDay(match.reviewedAt!);
      const source = sourceOf.get(match.itemId);
      const row = reviews.find((r) => r.day === day && r.sourceId === source && r.requestId === match.requestId)!;
      const same = matches.filter(
        (m) => m.requestId === match.requestId && utcDay(m.reviewedAt!) === day && sourceOf.get(m.itemId) === source,
      );
      for (const verdict of ['fits', 'maybe', 'no'] as const) {
        expect(row[verdict]).toBeGreaterThanOrEqual(same.filter((m) => m.verdict === verdict).length);
      }
    }

    // Every working day of the eight weeks, up to the last one that has begun.
    const monday = Math.floor(now / DAY_MS) * DAY_MS - ((new Date(now).getUTCDay() + 6) % 7) * DAY_MS;
    for (let day = monday - 49 * DAY_MS; day <= now - DAY_MS; day += DAY_MS) {
      if ([0, 6].includes(new Date(day).getUTCDay())) continue;
      expect(perDay.get(utcDay(day))).toBeGreaterThanOrEqual(5);
    }
    for (const total of perDay.values()) expect(total).toBeLessThanOrEqual(15);

    for (const item of items) expect(item.receivedAt).toBeLessThanOrEqual(now);
    for (const match of matches) {
      expect(match.reviewedAt).toBeLessThanOrEqual(now);
      expect(match.ratedAt ?? 0).toBeLessThanOrEqual(now);
      const request = (await getRequest(db, match.requestId))!;
      expect(items.find((i) => i.id === match.itemId)!.receivedAt).toBeGreaterThanOrEqual(request.createdAt);
    }
  });

  it('explains every finding in the words of its advert', async () => {
    const { db } = await seeded(now);
    const rejected = await listRejected(db, {}, null, now);
    const { all } = await findings(db, now);
    const check = async (f: Pick<Finding, 'text' | 'answers' | 'verdict' | 'score'>, title: string, requestId: number) => {
      const conditions = (await getRequest(db, requestId))!.conditions;
      expect(f.answers.map((a) => a.conditionId)).toEqual(conditions.map((c) => c.id));
      // A yes to an exclude without words is stored as unknown, and only the verdict remembers it.
      const doubt = excludeDoubt(f.verdict, f.answers);
      const raw = f.answers.map((a) => (doubt && a.kind === 'exclude' ? { ...a, answer: 'yes' as const } : a));
      expect(decideVerdict(conditions, raw, [f.text, title])).toEqual({ verdict: f.verdict, score: f.score, answers: f.answers });
    };
    for (const f of all) {
      await check(f, f.source.title, f.request.id);
      expect(f.explanation).toBeTruthy();
      // A question to the author stands where something is still unclear, and only there.
      expect(Boolean(f.toClarify), f.text).toBe(f.verdict === 'maybe');
      expect(keepPresentContacts(f.contacts, f.text)).toEqual(f.contacts);
      for (const fact of f.facts) expect(quoteIsPresent(fact.value, [f.text]), `${fact.value} / ${f.text}`).toBe(true);
    }
    expect(all.some((f) => f.answers.some((a) => a.kind === 'minus' && a.answer === 'yes'))).toBe(true);
    const matches = await db.select().from(searchMatches).where(eq(searchMatches.roomId, db.roomId));
    for (const row of rejected.rows) {
      for (const review of row.reviews) {
        const match = matches.find((m) => m.id === review.matchId)!;
        expect(match.verdict).toBe('no');
        await check({ text: row.text, answers: match.answers!, verdict: match.verdict, score: match.score }, row.source.title, match.requestId);
      }
    }
    for (const match of matches) expect(match.expiresAt === null || match.expiresAt > now).toBe(true);
  });

  it('leaves nothing to sort, nothing to delete and the section off', async () => {
    const { base, db } = await seeded(now);
    expect(await queueState(db, now)).toEqual({ waitingItems: 0, waitingMatches: 0, taken: 0, failed: 0, activeRequests: 2 });
    for (const id of Object.values(await requestIds(db))) await countRecheck(db, id, now);
    expect((await getSearchSettings(db)).enabled).toBe(false);
    expect(await db.select().from(roomSettings).where(eq(roomSettings.roomId, db.roomId))).toEqual([]);

    const size = async () => [
      (await db.select().from(searchItems).where(eq(searchItems.roomId, db.roomId))).length,
      (await db.select().from(searchMatches).where(eq(searchMatches.roomId, db.roomId))).length,
    ];
    const before = await size();
    await cleanupSearch(base, now);
    expect(await size()).toEqual(before);
  });
});

describe('the weeks of the totals', () => {
  const MONDAY = Date.UTC(2026, 11, 28);
  // In the morning the last working day is the one before, in the afternoon it is today.
  const loads = Array.from({ length: 7 }, (_, day) => [7, 15].map((hour) => new Date(MONDAY + day * DAY_MS + hour * 3_600_000))).flat();
  const share = (weeks: { good: number; total: number }[]) => sumBy(weeks, (w) => w.good) / sumBy(weeks, (w) => w.total);
  let base: BaseDb;
  let userId: number;

  beforeAll(async () => {
    base = await createBaseTestDb();
    const [user] = await base.insert(users).values({ login: 'host', name: 'Хост', passwordHash: 'x' }).returning();
    userId = user.id;
  });

  it.each(loads.map((date) => [date.toISOString(), date.getTime()] as const))(
    'show the sorting getting better, loaded at %s',
    async (name, now) => {
      const db = await addTestRoom(base, name);
      await seedSearch(db, userId, now);
      const weeks = await fullWeeks(db, now);
      const column = weeks.map((w) => `${w.good}/${w.total}`).join(' ');
      const latest = weeks.slice(-3);
      for (const week of latest) {
        // Fewer are shown muted, as saying nothing yet.
        expect(week.total, column).toBeGreaterThanOrEqual(FEW_RATINGS);
        expect(share([week]), column).toBeGreaterThan(share(weeks.slice(0, 3)));
      }
      expect(share(latest.slice(-1)), column).toBeGreaterThanOrEqual(share(latest.slice(-2, -1)));
    },
  );

  it('go from one in three to six in seven', async () => {
    const { db } = await seeded(NOW);
    const weeks = await fullWeeks(db, NOW);
    expect(weeks.map((w) => `${w.good}/${w.total}`)).toEqual(['1/3', '2/5', '3/6', '4/6', '5/7', '6/7']);
  });
});

describe('seedSearch in a second room', () => {
  it('works again, dated from its own `now`, in a few statements', async () => {
    const { base, db, userId } = await seeded(NOW);
    const other = await addTestRoom(base, 'Вторая');
    const later = NOW + 14 * DAY_MS;
    const execute = vi.spyOn(Reflect.get(base, '$client') as Client, 'execute');
    await seedSearch(other, userId, later);
    expect(execute).toHaveBeenCalledTimes(9);
    execute.mockRestore();

    const first = await findings(db, NOW);
    const second = await findings(other, later);
    expect(second.all.map((f) => [f.text, f.verdict, f.receivedAt - 14 * DAY_MS])).toEqual(
      first.all.map((f) => [f.text, f.verdict, f.receivedAt]),
    );
  });
});

describe('seedSearch in a month without a working day yet', () => {
  it('leaves the month without spending', async () => {
    // Monday the 1st, before the working day.
    const now = Date.UTC(2027, 1, 1, 7);
    const { db } = await seeded(now);
    const usage = await db.select().from(searchUsage).where(eq(searchUsage.roomId, db.roomId));
    expect(usage.filter((row) => row.month === utcMonth(now))).toEqual([]);
    expect((await searchSpend(db, now)).total).toBe(0);
  });
});
