import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import * as schema from './schema';

export type Db = LibSQLDatabase<typeof schema>;

export const DEFAULT_DB_URL = 'file:./data/hr.db';

/** Opens a database; for `file:` URLs the parent folder is created if missing. */
export function createDb(url: string): Db {
  if (url.startsWith('file:')) {
    mkdirSync(path.dirname(url.slice('file:'.length)), { recursive: true });
  }
  return drizzle(createClient({ url }), { schema });
}

// One client per process (also across dev hot reloads), opened on first use so
// that importing this module (tests, build) does not touch the database file.
const globalForDb = globalThis as unknown as { hrDb?: Db };

function appDb(): Db {
  return (globalForDb.hrDb ??= createDb(process.env.HR_DB_URL ?? DEFAULT_DB_URL));
}

export const db: Db = new Proxy({} as Db, {
  get(_target, prop) {
    const real = appDb();
    const value = Reflect.get(real, prop, real);
    return typeof value === 'function' ? value.bind(real) : value;
  },
});
