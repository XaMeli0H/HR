import type { Db } from '@/db';
import {
  searchConditions,
  searchDailyRequests,
  searchDailySources,
  searchItems,
  searchMatches,
  searchRequests,
  searchSources,
  searchUsage,
} from '@/db/schema';
import { DAY_MS, FINDING_TTL_MS, ITEM_TTL_MS } from '@/features/search/const';
import { utcDay, utcMonth } from '@/features/search/time';

const MODEL = 'claude-opus-5-6';

/**
 * The demo of the search: one request for candidates, a source, an advert that suits it and
 * one the quick screen dropped. Written as rows, not through the queue: the demo never calls
 * the AI service. Whether the room sees the section is the host's switch, not set here.
 */
export async function seedSearch(db: Db, userId: number, now: number): Promise<void> {
  const roomId = db.roomId;
  const created = now - 3 * DAY_MS;
  const received = now - DAY_MS;
  const reviewed = received + 60_000;
  const day = utcDay(reviewed);

  const [request] = await db
    .insert(searchRequests)
    .values({
      roomId,
      kind: 'candidate',
      title: 'Сварщики в Германию',
      text: 'Ищем сварщиков с опытом от двух лет, готовых ехать на работу в Германию. Агентства и работодатели не нужны.',
      brief: {
        looking: 'сварщик с опытом, который сам ищет работу',
        author: 'тот, кто ищет работу',
        geography: 'готов ехать в Германию',
        languages: 'русский, румынский',
        extract: ['опыт', 'гражданство', 'когда готов выехать'],
      },
      language: 'ru',
      createdByUserId: userId,
      createdAt: created,
      updatedAt: created,
    })
    .returning();

  const [must, , exclude] = await db
    .insert(searchConditions)
    .values([
      { roomId, requestId: request.id, kind: 'must', text: 'Человек ищет работу сварщиком', position: 0, createdAt: created },
      { roomId, requestId: request.id, kind: 'plus', text: 'Опыт от двух лет', position: 1, createdAt: created },
      { roomId, requestId: request.id, kind: 'exclude', text: 'Объявление от работодателя или агентства', position: 2, createdAt: created },
    ])
    .returning();

  const [source] = await db
    .insert(searchSources)
    .values({ roomId, kind: 'manual', externalId: 'работа в европе', title: 'Работа в Европе', createdAt: created })
    .returning();

  const fitting =
    'Ищу работу сварщиком в Германии. Опыт 6 лет, полуавтомат и аргон, есть сертификаты. Гражданство Молдовы, готов выехать через две недели. Телефон +373 69 555 010';
  const dropped = 'Продаю диван в хорошем состоянии, самовывоз из Кишинёва. Писать в личные сообщения.';
  const [suits] = await db
    .insert(searchItems)
    .values(
      [
        { externalId: 'demo-1', authorName: 'Ион Чебан', authorKey: 'manual:ион чебан', text: fitting },
        { externalId: 'demo-2', authorName: null, authorKey: null, text: dropped },
      ].map((item) => ({
        ...item,
        roomId,
        sourceId: source.id,
        folded: item.text.toLowerCase(),
        receivedAt: received,
        textHash: item.externalId,
        screenState: 'done' as const,
        seenBy: [request.id],
        expiresAt: received + ITEM_TTL_MS,
      })),
    )
    .returning();

  await db.insert(searchMatches).values({
    roomId,
    requestId: request.id,
    itemId: suits.id,
    reason: 'screen',
    state: 'done',
    requestVersion: request.version,
    verdict: 'fits',
    score: 85,
    explanation: 'Человек сам ищет работу сварщиком в Германии и пишет про шесть лет опыта.',
    toClarify: 'Какие сертификаты и есть ли действующий загранпаспорт.',
    answers: [
      { conditionId: must.id, kind: 'must', text: must.text, answer: 'yes', quote: 'Ищу работу сварщиком в Германии' },
      { conditionId: exclude.id, kind: 'exclude', text: exclude.text, answer: 'no', quote: null },
    ],
    facts: [
      { key: 'опыт', value: '6 лет' },
      { key: 'гражданство', value: 'Молдова' },
      { key: 'когда готов выехать', value: 'через две недели' },
    ],
    contacts: [{ type: 'phone', value: '+373 69 555 010' }],
    createdAt: received,
    reviewedAt: reviewed,
    expiresAt: reviewed + FINDING_TTL_MS,
  });

  await db.insert(searchUsage).values(
    [
      { step: 'screen' as const, costMicroUsd: 4_200, inputTokens: 900, outputTokens: 60 },
      { step: 'review' as const, costMicroUsd: 21_500, inputTokens: 2_400, outputTokens: 520 },
    ].map((use) => ({
      ...use,
      roomId,
      month: utcMonth(reviewed),
      day,
      requestId: use.step === 'review' ? request.id : null,
      model: MODEL,
      state: 'done' as const,
      createdAt: reviewed,
    })),
  );

  await db.insert(searchDailySources).values({ roomId, day, sourceId: source.id, received: 2, screenedOut: 1 });
  await db
    .insert(searchDailyRequests)
    .values({ roomId, day, sourceId: source.id, requestId: request.id, reviewed: 1, fits: 1 });
}
