import { and, asc, count, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { inRoom, type BaseDb, type Db } from '@/db';
import {
  auditLog,
  candidateContacts,
  candidates,
  commissionAccruals,
  deadlines,
  documents,
  employerInteractions,
  employerOffers,
  employers,
  expenses,
  housingBeds,
  housingBlocks,
  housingBookings,
  housingCosts,
  housingEvents,
  housingLeases,
  housingLocations,
  housingProperties,
  housingStayCharges,
  housingStays,
  housingUnits,
  placements,
  reimbursements,
  roomRates,
  roomSettings,
  rooms,
  passwordLinks,
  searchConditions,
  searchDailyRequests,
  searchDailySources,
  searchItems,
  searchMatches,
  searchRequests,
  searchSources,
  searchUsage,
  sessions,
  stageHistory,
  users,
  vacancies,
  vacancyCandidates,
  vacancyFiles,
  vacancyRecruiters,
} from '@/db/schema';
import { AppError } from '@/lib/action';
import { storage } from '@/lib/storage';
import { ROOM_NAME_MAX_LENGTH } from './limits';

/*
 * Rooms: separate sets of data inside one installation (a working one, a demo one, ...).
 * Only a host manages them; these functions take the whole database (`BaseDb`), and the
 * actions that call them check that the caller is a host.
 */

export type Room = typeof rooms.$inferSelect;
export type RoomListItem = Room & { candidates: number; employees: number; housingLocations: number };

type RoomTable = SQLiteTable & { roomId: SQLiteColumn };

/**
 * Every table of room data, children before the rows they point to: deleting a room goes
 * through this list in order. A new table of room data must be added here (a test
 * compares the list with the schema).
 */
export const ROOM_TABLES: readonly RoomTable[] = [
  searchDailyRequests,
  searchDailySources,
  searchUsage,
  searchMatches,
  searchItems,
  searchConditions,
  searchRequests,
  searchSources,
  auditLog,
  housingEvents,
  housingBookings,
  housingStayCharges,
  housingStays,
  housingCosts,
  housingLeases,
  housingBlocks,
  housingBeds,
  housingUnits,
  housingProperties,
  housingLocations,
  commissionAccruals,
  reimbursements,
  expenses,
  documents,
  deadlines,
  placements,
  stageHistory,
  vacancyCandidates,
  vacancyFiles,
  vacancyRecruiters,
  vacancies,
  candidateContacts,
  candidates,
  employerInteractions,
  employerOffers,
  employers,
  roomRates,
  roomSettings,
];

function cleanName(name: string): string {
  const clean = name.trim().replace(/\s+/g, ' ');
  if (!clean) throw new AppError('common.errors.required', 'name');
  if (Array.from(clean).length > ROOM_NAME_MAX_LENGTH) throw new AppError('common.errors.invalid', 'name');
  return clean;
}

/** Names are compared without regard to case, in any alphabet (SQLite's own comparison folds only ASCII). */
async function assertNameFree(db: BaseDb, name: string, exceptId?: number): Promise<void> {
  const key = name.toLocaleLowerCase();
  const others = await db.select({ id: rooms.id, name: rooms.name }).from(rooms);
  if (others.some((r) => r.id !== exceptId && r.name.toLocaleLowerCase() === key)) {
    throw new AppError('rooms.errors.nameTaken', 'name');
  }
}

/**
 * All rooms, oldest first, with how many candidates and employees each has. The counts are
 * grouped queries merged here, not correlated subqueries: in a single-table select drizzle
 * drops table qualifiers inside `sql`, which would compare a table's columns with themselves.
 */
export async function listRooms(db: BaseDb): Promise<RoomListItem[]> {
  const [list, byCandidates, byEmployees, byLocations] = await Promise.all([
    db.select().from(rooms).orderBy(asc(rooms.id)),
    db.select({ roomId: candidates.roomId, n: count() }).from(candidates).groupBy(candidates.roomId),
    db.select({ roomId: users.roomId, n: count() }).from(users).where(isNotNull(users.roomId)).groupBy(users.roomId),
    db.select({ roomId: housingLocations.roomId, n: count() }).from(housingLocations).groupBy(housingLocations.roomId),
  ]);
  const candidatesOf = new Map(byCandidates.map((row) => [row.roomId, row.n]));
  const employeesOf = new Map(byEmployees.map((row) => [row.roomId, row.n]));
  const locationsOf = new Map(byLocations.map((row) => [row.roomId, row.n]));
  return list.map((room) => ({
    ...room,
    candidates: candidatesOf.get(room.id) ?? 0,
    employees: employeesOf.get(room.id) ?? 0,
    housingLocations: locationsOf.get(room.id) ?? 0,
  }));
}

export async function getRoom(db: BaseDb, id: number): Promise<Room | null> {
  const [room] = await db.select().from(rooms).where(eq(rooms.id, id));
  return room ?? null;
}

async function requireRoom(db: BaseDb, id: number): Promise<Room> {
  return (await getRoom(db, id)) ?? notFound();
}

function notFound(): never {
  throw new AppError('rooms.errors.notFound');
}

export async function createRoom(db: BaseDb, name: string): Promise<Room> {
  const clean = cleanName(name);
  await assertNameFree(db, clean);
  const [room] = await db.insert(rooms).values({ name: clean }).returning();
  return room;
}

export async function renameRoom(db: BaseDb, id: number, name: string): Promise<Room> {
  const clean = cleanName(name);
  await requireRoom(db, id);
  await assertNameFree(db, clean, id);
  const [room] = await db.update(rooms).set({ name: clean }).where(eq(rooms.id, id)).returning();
  return room ?? notFound();
}

/** True while the room has no data of its own (employees do not count). */
export async function isRoomEmpty(db: Db): Promise<boolean> {
  for (const table of ROOM_TABLES) {
    if (table === roomRates || table === roomSettings) continue;
    const [{ n }] = await db.select({ n: count() }).from(table).where(eq(table.roomId, db.roomId));
    if (n > 0) return false;
  }
  return true;
}

/** Marks a room as being loaded with demo data, unless a load was already started there; true when this call marked it. */
export async function claimDemo(db: BaseDb, id: number): Promise<boolean> {
  const claimed = await db
    .update(rooms)
    .set({ demo: 'started' })
    .where(and(eq(rooms.id, id), isNull(rooms.demo)))
    .returning({ id: rooms.id });
  return claimed.length > 0;
}

/** Marks the state of the demo load of a room: started, finished, or (null) none. */
export async function setDemoState(db: BaseDb, id: number, demo: Room['demo']): Promise<void> {
  await db.update(rooms).set({ demo }).where(eq(rooms.id, id));
}

/**
 * Deletes a room with everything in it: its data, its employees with their sessions, and
 * the stored files. Hosts who were working in it are moved out to the rooms page. The
 * database part is one transaction; the files are removed afterwards (a file that cannot
 * be removed is logged and left: nothing points to it any more).
 */
export async function deleteRoom(db: BaseDb, id: number): Promise<void> {
  await requireRoom(db, id);
  const room = inRoom(db, id);
  const files = await room.select({ storedPath: documents.storedPath }).from(documents).where(eq(documents.roomId, id));
  const leaseFiles = await room
    .select({ storedPath: housingLeases.storedPath })
    .from(housingLeases)
    .where(and(eq(housingLeases.roomId, id), isNotNull(housingLeases.storedPath)));
  for (const { storedPath } of leaseFiles) if (storedPath) files.push({ storedPath });
  files.push(...(await room.select({ storedPath: vacancyFiles.storedPath }).from(vacancyFiles).where(eq(vacancyFiles.roomId, id))));
  const offerFiles = await room
    .select({ storedPath: employerOffers.storedPath })
    .from(employerOffers)
    .where(and(eq(employerOffers.roomId, id), isNotNull(employerOffers.storedPath)));
  for (const { storedPath } of offerFiles) if (storedPath) files.push({ storedPath });

  await db.transaction(async (tx) => {
    for (const table of ROOM_TABLES) await tx.delete(table).where(eq(table.roomId, id));
    const staff = tx.select({ id: users.id }).from(users).where(eq(users.roomId, id));
    await tx.delete(sessions).where(inArray(sessions.userId, staff));
    await tx.delete(passwordLinks).where(inArray(passwordLinks.userId, staff));
    await tx.update(sessions).set({ roomId: null }).where(eq(sessions.roomId, id));
    await tx.delete(users).where(eq(users.roomId, id));
    await tx.delete(rooms).where(eq(rooms.id, id));
  });

  for (const { storedPath } of files) {
    try {
      await storage.remove(storedPath);
    } catch (error) {
      console.error('rooms: could not remove file of a deleted room', storedPath, error);
    }
  }
}

/** The hosts, for the rooms page (who else can manage the rooms). */
export async function listHosts(db: BaseDb): Promise<{ id: number; login: string; name: string }[]> {
  return db
    .select({ id: users.id, login: users.login, name: users.name })
    .from(users)
    .where(and(isNull(users.roomId), isNull(users.disabledAt)))
    .orderBy(asc(users.name));
}
