import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { createClient, type Client, type Transaction, type TransactionMode } from '@libsql/client';
import { sql } from 'drizzle-orm';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { onVercel, type EnvLike } from '@/lib/hosting';
import * as schema from './schema';

/** The whole database: accounts, sessions and the list of rooms. Room data is reached through `Db`. */
export type BaseDb = LibSQLDatabase<typeof schema>;

/**
 * The database as one room sees it. Every service of room data takes this and filters by
 * `db.roomId`; a plain `BaseDb` is not accepted there, so no page or action can reach room
 * data without saying which room it means.
 */
export type Db = BaseDb & { readonly roomId: number };

/** The handle of one room. Shares the connection with `base`. */
export function inRoom(base: BaseDb, roomId: number): Db {
  if (!Number.isSafeInteger(roomId) || roomId <= 0) throw new Error('db: invalid room id');
  // The prototype chain keeps every drizzle method working on the same connection.
  return Object.assign(Object.create(base) as BaseDb, { roomId }) as Db;
}

export const DEFAULT_DB_URL = 'file:./data/hr.db';

export type DbConfig = { url: string; authToken?: string };

/**
 * Where the database is. `HR_DB_URL` (with `HR_DB_AUTH_TOKEN` for a remote one) decides.
 * Only on Vercel, and only without it, `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` are read:
 * the Turso integration sets them there. Each token goes only to the address it came with.
 * On Vercel there is no disk to keep a database file on, so a `file:` URL is refused there.
 */
export function dbConfig(env: EnvLike = process.env): DbConfig {
  const own = env.HR_DB_URL?.trim();
  const hosted = onVercel(env);
  const url = own || (hosted ? env.TURSO_DATABASE_URL?.trim() : undefined) || DEFAULT_DB_URL;
  if (hosted && url.startsWith('file:')) {
    throw new Error(
      'База не настроена: на Vercel нужна облачная база. Подключите Turso к проекту ' +
        '(появятся TURSO_DATABASE_URL и TURSO_AUTH_TOKEN) или задайте HR_DB_URL и HR_DB_AUTH_TOKEN.',
    );
  }
  if (url.startsWith('file:')) return { url };
  return { url, authToken: (own ? env.HR_DB_AUTH_TOKEN : env.TURSO_AUTH_TOKEN)?.trim() || undefined };
}

/**
 * A condition that is always true and says, in the statement itself, that it spans every
 * room on purpose (ids are numbered across rooms; the host counts rows of all rooms).
 * Everything else on room data filters by `roomId`; the test suite fails a statement that
 * does neither.
 */
export const ALL_ROOMS = sql.raw('/* all rooms */ 1 = 1');

/** How long a statement waits while another process (backup, a script) holds the database file. */
export const BUSY_TIMEOUT_MS = 5000;

/**
 * Lets one transaction at a time run in this process, and statements outside a transaction
 * wait for it to end. The local driver gives each transaction its own pooled connection, so two
 * requests writing at once made the second fail at once with SQLITE_BUSY; and since the driver
 * is synchronous, a busy wait inside one process would only freeze it. Here the second request
 * waits in line instead. Statements run on the transaction object itself do not wait.
 */
export function serializeTransactions(client: Client): Client {
  let tail: Promise<void> = Promise.resolve();
  const turn = (): Promise<() => void> => {
    let release!: () => void;
    const mine = new Promise<void>((resolve) => (release = resolve));
    const ready = tail.then(() => release);
    tail = tail.then(() => mine);
    return ready;
  };
  const once = async <T>(run: () => Promise<T>): Promise<T> => {
    const release = await turn();
    try {
      return await run();
    } finally {
      release();
    }
  };
  const execute = client.execute.bind(client) as (...args: unknown[]) => Promise<unknown>;
  const batch = client.batch.bind(client) as (...args: unknown[]) => Promise<unknown>;
  const executeMultiple = client.executeMultiple.bind(client);
  const migrate = client.migrate.bind(client);
  const transaction = client.transaction.bind(client);
  client.execute = ((...args: unknown[]) => once(() => execute(...args))) as Client['execute'];
  client.batch = ((...args: unknown[]) => once(() => batch(...args))) as Client['batch'];
  client.executeMultiple = (text) => once(() => executeMultiple(text));
  client.migrate = (stmts) => once(() => migrate(stmts));
  client.transaction = (async (mode?: TransactionMode) => {
    const release = await turn();
    let tx: Transaction;
    try {
      tx = await transaction(mode);
    } catch (e) {
      release();
      throw e;
    }
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        release();
      }
    };
    const commit = tx.commit.bind(tx);
    const rollback = tx.rollback.bind(tx);
    const close = tx.close.bind(tx);
    tx.commit = () => commit().finally(finish);
    tx.rollback = () => rollback().finally(finish);
    tx.close = () => {
      try {
        close();
      } finally {
        finish();
      }
    };
    return tx;
  }) as Client['transaction'];
  return client;
}

/** Opens a database; for `file:` URLs the parent folder is created if missing. */
export function createDb(url: string, authToken?: string): BaseDb {
  if (url.startsWith('file:')) {
    mkdirSync(path.dirname(url.slice('file:'.length)), { recursive: true });
  }
  const client = createClient({ url, authToken, timeout: BUSY_TIMEOUT_MS });
  return drizzle(url.startsWith('file:') ? serializeTransactions(client) : client, { schema });
}

/** Closes the connection of a database opened with `createDb` (command-line scripts). */
export function closeDb(db: BaseDb): void {
  (db as unknown as { $client: { close(): void } }).$client.close();
}

// One client per process (also across dev hot reloads), opened on first use so
// that importing this module (tests, build) does not touch the database file.
const globalForDb = globalThis as unknown as { hrDb?: BaseDb };

function appDb(): BaseDb {
  if (!globalForDb.hrDb) {
    const { url, authToken } = dbConfig();
    globalForDb.hrDb = createDb(url, authToken);
  }
  return globalForDb.hrDb;
}

export const db: BaseDb = new Proxy({} as BaseDb, {
  get(_target, prop) {
    const real = appDb();
    const value = Reflect.get(real, prop, real);
    return typeof value === 'function' ? value.bind(real) : value;
  },
});
