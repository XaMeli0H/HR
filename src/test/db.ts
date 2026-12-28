import type { Client, InStatement } from '@libsql/client';
import { createDb, inRoom, type BaseDb, type Db } from '@/db';
import { migrate } from '@/db/migrate';
import { rooms } from '@/db/schema';

/** Tables of room data: a statement that touches one must name the room. */
const ROOM_TABLES = [
  'candidates',
  'stageHistory',
  'employers',
  'vacancies',
  'vacancyCandidates',
  'vacancyFiles',
  'vacancyRecruiters',
  'placements',
  'commissionAccruals',
  'expenses',
  'reimbursements',
  'documents',
  'deadlines',
  'candidateContacts',
  'employerInteractions',
  'employerOffers',
  'roomSettings',
  'roomRates',
  'housingLocations',
  'housingProperties',
  'housingUnits',
  'housingBeds',
  'housingBlocks',
  'housingLeases',
  'housingCosts',
  'housingStays',
  'housingStayCharges',
  'housingBookings',
  'housingEvents',
  'auditLog',
  'searchRequests',
  'searchConditions',
  'searchSources',
  'searchItems',
  'searchMatches',
  'searchUsage',
  'searchDailySources',
  'searchDailyRequests',
];
const TOUCHES_ROOM_DATA = new RegExp(`"(${ROOM_TABLES.join('|')})"`);

/** Throws for a statement on room data that does not mention `roomId` at all. */
export function assertNamesRoom(statement: InStatement): void {
  const sql = typeof statement === 'string' ? statement : statement.sql;
  // `ALL_ROOMS` (from `@/db`) marks the few statements that are meant to span rooms.
  if (sql.includes('/* all rooms */')) return;
  if (TOUCHES_ROOM_DATA.test(sql) && !sql.includes('"roomId"')) {
    throw new Error(`room guard: a query on room data that does not name the room:\n${sql}`);
  }
}

type Executor = Pick<Client, 'execute' | 'batch'>;

function guard(target: Executor): void {
  const execute = target.execute.bind(target) as (...args: unknown[]) => unknown;
  const batch = target.batch.bind(target) as (...args: unknown[]) => unknown;
  target.execute = ((...args: unknown[]) => {
    assertNamesRoom(args[0] as InStatement);
    return execute(...args);
  }) as Client['execute'];
  target.batch = ((...args: unknown[]) => {
    for (const statement of args[0] as InStatement[]) assertNamesRoom(statement);
    return batch(...args);
  }) as Client['batch'];
}

/**
 * Makes every later statement on room data fail unless it names the room. A net under the
 * whole test suite: a service that forgets `roomId` in one query fails the tests that use it.
 * (It cannot tell a right filter from a wrong one; the isolation tests do that.)
 */
export function guardRoomScope(db: BaseDb): void {
  const client = (db as unknown as { $client: Client }).$client;
  guard(client);
  const transaction = client.transaction.bind(client) as (...args: unknown[]) => Promise<Executor>;
  client.transaction = (async (...args: unknown[]) => {
    const tx = await transaction(...args);
    guard(tx);
    return tx;
  }) as Client['transaction'];
}

/** A fresh in-memory database with all migrations applied and no rooms. */
export async function createBaseTestDb(): Promise<BaseDb> {
  const db = createDb(':memory:');
  await migrate(db);
  guardRoomScope(db);
  return db;
}

/** Adds a room to a test database and returns its handle. */
export async function addTestRoom(db: BaseDb, name = 'Room'): Promise<Db> {
  const [room] = await db.insert(rooms).values({ name }).returning();
  return inRoom(db, room.id);
}

/**
 * A fresh in-memory database with one room, as that room sees it. For two rooms on one
 * database (isolation tests): `const other = await addTestRoom(db, 'Other')`.
 */
export async function createTestDb(): Promise<Db> {
  return addTestRoom(await createBaseTestDb(), 'Test room');
}
