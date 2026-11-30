import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import type { Db } from '@/db';
import type { HousingEventType } from '@/db/enums';
import { auditLog, candidates, housingBeds, housingEvents, housingProperties, housingStays, housingUnits, users } from '@/db/schema';

/*
 * The manager's feed: events of the locations a user manages (and those of locations
 * without a manager, so nothing is lost), newest first.
 */

export type HousingEventView = {
  id: number;
  type: HousingEventType;
  date: string | null;
  at: number;
  read: boolean;
  candidateId: number | null;
  candidateName: string | null;
  plannedCheckOutDate: string | null;
  propertyId: number | null;
  propertyName: string | null;
  unitNumber: string | null;
  bedNumber: string | null;
};

const mine = (userId: number) => or(eq(housingEvents.userId, userId), isNull(housingEvents.userId));

export async function listHousingEvents(db: Db, userId: number, limit = 20): Promise<HousingEventView[]> {
  const roomId = db.roomId;
  const rows = await db
    .select({
      id: housingEvents.id,
      type: housingEvents.type,
      date: housingEvents.date,
      at: housingEvents.at,
      readAt: housingEvents.readAt,
      candidateId: housingStays.candidateId,
      firstName: candidates.firstName,
      lastName: candidates.lastName,
      plannedCheckOutDate: housingStays.plannedCheckOutDate,
      propertyId: housingProperties.id,
      propertyName: housingProperties.name,
      unitNumber: housingUnits.number,
      bedNumber: housingBeds.number,
    })
    .from(housingEvents)
    .leftJoin(housingStays, and(eq(housingStays.id, housingEvents.stayId), eq(housingStays.roomId, roomId)))
    .leftJoin(candidates, and(eq(candidates.id, housingStays.candidateId), eq(candidates.roomId, roomId)))
    .leftJoin(housingBeds, and(eq(housingBeds.id, housingStays.bedId), eq(housingBeds.roomId, roomId)))
    .leftJoin(housingUnits, and(eq(housingUnits.id, housingBeds.unitId), eq(housingUnits.roomId, roomId)))
    .leftJoin(housingProperties, and(eq(housingProperties.id, housingUnits.propertyId), eq(housingProperties.roomId, roomId)))
    .where(and(eq(housingEvents.roomId, roomId), mine(userId)))
    .orderBy(desc(housingEvents.at), desc(housingEvents.id))
    .limit(limit);
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    date: r.date,
    at: r.at,
    read: r.readAt !== null,
    candidateId: r.candidateId,
    candidateName: [r.firstName, r.lastName].filter(Boolean).join(' ') || null,
    plannedCheckOutDate: r.plannedCheckOutDate,
    propertyId: r.propertyId,
    propertyName: r.propertyName,
    unitNumber: r.unitNumber,
    bedNumber: r.bedNumber,
  }));
}

export async function countUnreadHousingEvents(db: Db, userId: number): Promise<number> {
  const rows = await db
    .select({ id: housingEvents.id })
    .from(housingEvents)
    .where(and(eq(housingEvents.roomId, db.roomId), mine(userId), isNull(housingEvents.readAt)));
  return rows.length;
}

/** Marks the given events (or all of the user's when `ids` is empty) as read. */
export async function markHousingEventsRead(db: Db, userId: number, ids: number[] = []): Promise<void> {
  await db
    .update(housingEvents)
    .set({ readAt: Date.now() })
    .where(
      and(
        eq(housingEvents.roomId, db.roomId),
        mine(userId),
        isNull(housingEvents.readAt),
        ids.length > 0 ? inArray(housingEvents.id, ids) : undefined,
      ),
    );
}

export type AuditEntry = {
  id: number;
  at: number;
  userName: string | null;
  entity: string;
  entityId: number;
  action: string;
  data: Record<string, unknown> | null;
};

/** The change log of housing records, newest first. */
export async function listHousingAudit(
  db: Db,
  opts: { entity?: string; page?: number; pageSize?: number } = {},
): Promise<{ rows: AuditEntry[]; hasMore: boolean }> {
  const pageSize = opts.pageSize ?? 50;
  const page = Math.max(1, opts.page ?? 1);
  const rows = await db
    .select({
      id: auditLog.id,
      at: auditLog.at,
      userName: users.name,
      entity: auditLog.entity,
      entityId: auditLog.entityId,
      action: auditLog.action,
      data: auditLog.data,
    })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.userId))
    .where(and(eq(auditLog.roomId, db.roomId), opts.entity ? eq(auditLog.entity, opts.entity) : undefined))
    .orderBy(desc(auditLog.at), desc(auditLog.id))
    .limit(pageSize + 1)
    .offset((page - 1) * pageSize);
  return {
    hasMore: rows.length > pageSize,
    rows: rows.slice(0, pageSize).map((r) => {
      let data: Record<string, unknown> | null = null;
      try {
        data = r.data ? (JSON.parse(r.data) as Record<string, unknown>) : null;
      } catch {
        data = null;
      }
      return { ...r, data };
    }),
  };
}
