import path from 'node:path';
import { migrate as runMigrations } from 'drizzle-orm/libsql/migrator';
import type { BaseDb } from './index';

const MIGRATIONS_FOLDER = path.join(process.cwd(), 'drizzle');

/** Applies pending migrations from `drizzle/`; safe to call repeatedly. */
export async function migrate(db: BaseDb): Promise<void> {
  await runMigrations(db, { migrationsFolder: MIGRATIONS_FOLDER });
}
