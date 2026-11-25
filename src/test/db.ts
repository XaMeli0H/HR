import { createDb, type Db } from '@/db';
import { migrate } from '@/db/migrate';

/** A fresh in-memory database with all migrations applied. */
export async function createTestDb(): Promise<Db> {
  const db = createDb(':memory:');
  await migrate(db);
  return db;
}
