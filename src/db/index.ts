import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { onVercel, type EnvLike } from '@/lib/hosting';
import * as schema from './schema';

export type Db = LibSQLDatabase<typeof schema>;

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

/** Opens a database; for `file:` URLs the parent folder is created if missing. */
export function createDb(url: string, authToken?: string): Db {
  if (url.startsWith('file:')) {
    mkdirSync(path.dirname(url.slice('file:'.length)), { recursive: true });
  }
  return drizzle(createClient({ url, authToken }), { schema });
}

/** Closes the connection of a database opened with `createDb` (command-line scripts). */
export function closeDb(db: Db): void {
  (db as unknown as { $client: { close(): void } }).$client.close();
}

// One client per process (also across dev hot reloads), opened on first use so
// that importing this module (tests, build) does not touch the database file.
const globalForDb = globalThis as unknown as { hrDb?: Db };

function appDb(): Db {
  if (!globalForDb.hrDb) {
    const { url, authToken } = dbConfig();
    globalForDb.hrDb = createDb(url, authToken);
  }
  return globalForDb.hrDb;
}

export const db: Db = new Proxy({} as Db, {
  get(_target, prop) {
    const real = appDb();
    const value = Reflect.get(real, prop, real);
    return typeof value === 'function' ? value.bind(real) : value;
  },
});
