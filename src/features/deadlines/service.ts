import { and, asc, desc, eq, isNotNull, isNull, or, type SQL } from 'drizzle-orm';
import type { Db } from '@/db';
import { candidates, deadlines, users } from '@/db/schema';
import { AppError } from '@/lib/action';

export type Deadline = typeof deadlines.$inferSelect;

export type DeadlineInput = {
  title: string;
  /** `YYYY-MM-DD`. */
  dueDate: string;
  /** `HH:MM`, optional */
  dueTime?: string | null;
  candidateId?: number | null;
  assignedUserId?: number | null;
  notes?: string | null;
};

/** A real calendar date in `YYYY-MM-DD` form (2026-02-30 is refused). */
function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function notFound(): never {
  throw new AppError('deadlines.errors.notFound');
}

/** `_userId` is kept for a uniform signature: the schema has no creator column. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function createDeadline(db: Db, input: DeadlineInput, _userId?: number): Promise<Deadline> {
  const title = input.title.trim();
  if (!title) throw new AppError('deadlines.errors.titleRequired', 'title');
  if (!isValidDate(input.dueDate)) throw new AppError('deadlines.errors.dateInvalid', 'dueDate');
  if (input.candidateId != null) {
    const [row] = await db
      .select({ id: candidates.id })
      .from(candidates)
      .where(and(eq(candidates.id, input.candidateId), eq(candidates.roomId, db.roomId)));
    if (!row) throw new AppError('candidates.errors.notFound', 'candidateId');
  }
  if (input.assignedUserId != null) {
    const [row] = await db
      .select({ id: users.id, disabledAt: users.disabledAt })
      .from(users)
      // An employee of this room or a host; somebody from another room is "not found".
      .where(and(eq(users.id, input.assignedUserId), or(eq(users.roomId, db.roomId), isNull(users.roomId))));
    if (!row) throw new AppError('deadlines.errors.userNotFound', 'assignedUserId');
    if (row.disabledAt !== null) throw new AppError('deadlines.errors.userDeactivated', 'assignedUserId');
  }
  const [row] = await db
    .insert(deadlines)
    .values({
      roomId: db.roomId,
      title,
      dueDate: input.dueDate,
      dueTime: input.dueTime || null,
      candidateId: input.candidateId ?? null,
      assignedUserId: input.assignedUserId ?? null,
      notes: input.notes?.trim() || null,
      createdAt: Date.now(),
    })
    .returning();
  return row;
}

async function setDoneAt(db: Db, id: number, doneAt: number | null): Promise<Deadline> {
  const [row] = await db
    .update(deadlines)
    .set({ doneAt })
    .where(and(eq(deadlines.id, id), eq(deadlines.roomId, db.roomId)))
    .returning();
  return row ?? notFound();
}

export async function completeDeadline(db: Db, id: number): Promise<Deadline> {
  return setDoneAt(db, id, Date.now());
}

/** Undoes a mis-click on "done". */
export async function reopenDeadline(db: Db, id: number): Promise<Deadline> {
  return setDoneAt(db, id, null);
}

export async function deleteDeadline(db: Db, id: number): Promise<void> {
  const deleted = await db
    .delete(deadlines)
    .where(and(eq(deadlines.id, id), eq(deadlines.roomId, db.roomId)))
    .returning({ id: deadlines.id });
  if (deleted.length === 0) notFound();
}

export type DeadlineListItem = Deadline & { assignedUserName: string | null };

/** By due date; done ones only when `includeDone`. */
export async function listDeadlines(
  db: Db,
  filter: { candidateId?: number; includeDone?: boolean } = {},
): Promise<DeadlineListItem[]> {
  const conditions: SQL[] = [eq(deadlines.roomId, db.roomId)];
  if (filter.candidateId) conditions.push(eq(deadlines.candidateId, filter.candidateId));
  if (!filter.includeDone) conditions.push(isNull(deadlines.doneAt));
  const rows = await db
    .select({ deadline: deadlines, assignedUserName: users.name })
    .from(deadlines)
    .leftJoin(users, eq(users.id, deadlines.assignedUserId))
    .where(and(...conditions))
    .orderBy(asc(deadlines.dueDate), asc(deadlines.id));
  return rows.map((r) => ({ ...r.deadline, assignedUserName: r.assignedUserName }));
}

export type DoneDeadlineItem = DeadlineListItem & { candidateName: string | null };

/** The most recently completed deadlines (all candidates and general ones), newest first. */
export async function listDoneDeadlines(db: Db, limit = 50): Promise<DoneDeadlineItem[]> {
  const rows = await db
    .select({
      deadline: deadlines,
      assignedUserName: users.name,
      firstName: candidates.firstName,
      lastName: candidates.lastName,
    })
    .from(deadlines)
    .leftJoin(users, eq(users.id, deadlines.assignedUserId))
    .leftJoin(candidates, and(eq(candidates.id, deadlines.candidateId), eq(candidates.roomId, db.roomId)))
    .where(and(eq(deadlines.roomId, db.roomId), isNotNull(deadlines.doneAt)))
    .orderBy(desc(deadlines.doneAt), desc(deadlines.id))
    .limit(limit);
  return rows.map((r) => ({
    ...r.deadline,
    assignedUserName: r.assignedUserName,
    candidateName: r.firstName === null ? null : `${r.firstName} ${r.lastName}`,
  }));
}
