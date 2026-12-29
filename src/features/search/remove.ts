import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { searchItems, searchRequests, searchSources } from '@/db/schema';
import { canManageStaff } from '@/features/settings/invites';
import { AppError } from '@/lib/action';
import type { SessionUser } from '@/lib/auth';

/* Deleting for good what the search has collected. */

type Remover = Pick<SessionUser, 'id' | 'isHost'>;

const IMMEDIATE = { behavior: 'immediate' } as const;
const PORTION = 500;

async function assertMayRemove(db: Db, user: Remover): Promise<void> {
  if (!(await canManageStaff(db, user))) throw new AppError('search.errors.ownerOnly');
}

/** Deletes a request for good, with its findings, ratings and numbers. The money it cost stays on the bill. */
export async function removeRequest(db: Db, user: Remover, id: number): Promise<void> {
  await assertMayRemove(db, user);
  const result = await db.delete(searchRequests).where(and(eq(searchRequests.roomId, db.roomId), eq(searchRequests.id, id)));
  if (result.rowsAffected === 0) throw new AppError('search.errors.notFound');
}

/** Deletes an advert for good, with its repeats and with the findings every request made from it. */
export async function removeItem(db: Db, user: Remover, id: number): Promise<void> {
  await assertMayRemove(db, user);
  const result = await db
    .delete(searchItems)
    // A repeat is not an advert of its own: it goes only with the first one.
    .where(and(eq(searchItems.roomId, db.roomId), eq(searchItems.id, id), sql`+${searchItems.sameAsId} is null`));
  if (result.rowsAffected === 0) throw new AppError('search.errors.notFound');
}

/** Erases everything the room's search has collected. Its switch, its limit and the record of spending stay. */
export async function wipeSearch(db: Db): Promise<void> {
  const roomId = db.roomId;
  // The adverts go in portions first, so that no single statement is too long for a remote database.
  for (;;) {
    const portion = db
      .select({ id: searchItems.id })
      .from(searchItems)
      // `+`: otherwise SQLite goes through the first adverts of all rooms.
      .where(and(eq(searchItems.roomId, roomId), sql`+${searchItems.sameAsId} is null`))
      .limit(PORTION);
    const result = await db.delete(searchItems).where(and(eq(searchItems.roomId, roomId), inArray(searchItems.id, portion)));
    if (result.rowsAffected < PORTION) break;
  }
  // Whatever came in meanwhile goes with its source.
  await db.transaction(async (tx) => {
    await tx.delete(searchRequests).where(eq(searchRequests.roomId, roomId));
    await tx.delete(searchSources).where(eq(searchSources.roomId, roomId));
  }, IMMEDIATE);
}
