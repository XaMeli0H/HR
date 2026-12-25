import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import { cache } from 'react';
import type { Db } from '@/db';
import type { DocumentType } from '@/db/enums';
import { candidates, deadlines, documents, users } from '@/db/schema';
import { housingReminders, type HousingReminder } from '@/features/housing/reminders';
import { daysBetween } from '@/lib/dates';

export type ReminderSource = 'manual' | 'document' | 'passport' | 'arrival' | 'checkout' | 'lease';
export const REMINDER_SOURCES: readonly ReminderSource[] = ['manual', 'document', 'passport', 'arrival', 'checkout', 'lease'];

export type Reminder = {
  source: ReminderSource;
  /** Deadline id, document id or candidate id, by source. */
  id: number;
  candidateId: number | null;
  candidateName: string | null;
  /** Manual: the deadline title; document: the document's own title or ''; passport: ''. */
  title: string;
  /** Manual deadlines only. */
  notes?: string | null;
  assignedUserName?: string | null;
  /** Housing items: where (the UI renders "property · room · bed"). */
  place?: HousingReminder['place'];
  /** Bookings of a guest (not a candidate). */
  guestName?: string | null;
  /** Leases: the end of the contract; dueDate is then the last day to give notice. */
  leaseEnd?: string;
  /** Only for documents: the UI renders the localized type label. */
  documentType?: DocumentType;
  dueDate: string;
  /** Manual tasks: optional `HH:MM`. */
  dueTime?: string | null;
  /** Negative when overdue; due today is 0. */
  daysLeft: number;
  overdue: boolean;
};

export type ReminderFilter = {
  today: string;
  /** Days ahead to include; null = no upper bound (overdue items are always included). */
  horizonDays: number | null;
  candidateId?: number;
};

/** Renewable identity and permit documents: only the latest expiry per candidate and type is a reminder. */
export const RENEWABLE_DOCUMENT_TYPES: readonly DocumentType[] = ['passport', 'visa', 'work_permit', 'residence_permit'];

const SOURCE_ORDER: Record<ReminderSource, number> = { manual: 0, document: 1, passport: 2, checkout: 3, arrival: 4, lease: 5 };

/**
 * Derived, never stored: open manual deadlines, document expiries and passport
 * expiries, in one list by due date. Candidate-bound items belong only to
 * `active` candidates; a deadline without a candidate is always eligible.
 * Only the latest expiry per (candidate, document type) counts, and a passport
 * document with an expiry replaces the candidate's own passport date. Items
 * past the horizon are dropped, overdue ones never.
 * Separate simple queries combined here: the data is small, and it avoids
 * correlated subqueries that would lose their table qualifier.
 */
export async function listReminders(db: Db, filter: ReminderFilter): Promise<Reminder[]> {
  const { today, horizonDays, candidateId } = filter;
  // The reads do not depend on each other: asked together, they cost one wait instead of five.
  const [activeRows, userRows, manual, docs, housing] = await Promise.all([
    db
      .select({
        id: candidates.id,
        firstName: candidates.firstName,
        lastName: candidates.lastName,
        passportExpiry: candidates.passportExpiry,
      })
      .from(candidates)
      .where(
        and(
          eq(candidates.roomId, db.roomId),
          eq(candidates.status, 'active'),
          candidateId ? eq(candidates.id, candidateId) : undefined,
        ),
      ),
    db.select({ id: users.id, name: users.name }).from(users),
    db
      .select()
      .from(deadlines)
      .where(
        and(
          eq(deadlines.roomId, db.roomId),
          isNull(deadlines.doneAt),
          candidateId ? eq(deadlines.candidateId, candidateId) : undefined,
        ),
      )
      .orderBy(asc(deadlines.id)),
    db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.roomId, db.roomId),
          isNotNull(documents.expiresAt),
          candidateId ? eq(documents.candidateId, candidateId) : undefined,
        ),
      )
      .orderBy(asc(documents.id)),
    housingReminders(db, today, candidateId),
  ]);
  const active = new Map(activeRows.map((c) => [c.id, c]));
  const nameOf = (id: number | null) => {
    const c = id === null ? undefined : active.get(id);
    return c ? `${c.firstName} ${c.lastName}` : null;
  };

  const all: Reminder[] = [];
  const add = (r: Omit<Reminder, 'daysLeft' | 'overdue'>) => {
    const daysLeft = daysBetween(today, r.dueDate);
    if (horizonDays === null || daysLeft <= horizonDays) all.push({ ...r, daysLeft, overdue: daysLeft < 0 });
  };

  const userNames = new Map(userRows.map((u) => [u.id, u.name]));
  for (const d of manual) {
    if (d.candidateId !== null && !active.has(d.candidateId)) continue;
    add({
      source: 'manual',
      id: d.id,
      candidateId: d.candidateId,
      candidateName: nameOf(d.candidateId),
      title: d.title,
      dueDate: d.dueDate,
      dueTime: d.dueTime,
      notes: d.notes,
      assignedUserName: d.assignedUserId === null ? null : (userNames.get(d.assignedUserId) ?? null),
    });
  }

  const kept: (typeof docs)[number][] = [];
  const latest = new Map<string, (typeof docs)[number]>();
  const passportWithExpiry = new Set<number>();
  for (const doc of docs) {
    if (!active.has(doc.candidateId)) continue;
    if (doc.type === 'passport') passportWithExpiry.add(doc.candidateId);
    if (!RENEWABLE_DOCUMENT_TYPES.includes(doc.type)) {
      kept.push(doc);
      continue;
    }
    const key = `${doc.candidateId}:${doc.type}`;
    const seen = latest.get(key);
    // Later expiry wins; on equal dates the newer document (higher id, scanned last) wins.
    if (!seen || doc.expiresAt! >= seen.expiresAt!) latest.set(key, doc);
  }
  for (const doc of [...kept, ...latest.values()]) {
    add({
      source: 'document',
      id: doc.id,
      candidateId: doc.candidateId,
      candidateName: nameOf(doc.candidateId),
      title: doc.title ?? '',
      documentType: doc.type,
      dueDate: doc.expiresAt!,
    });
  }

  for (const c of active.values()) {
    if (!c.passportExpiry || passportWithExpiry.has(c.id)) continue;
    add({
      source: 'passport',
      id: c.id,
      candidateId: c.id,
      candidateName: nameOf(c.id),
      title: '',
      dueDate: c.passportExpiry,
    });
  }

  for (const h of housing) add({ ...h, title: '' });

  return all.sort(
    (a, b) =>
      a.dueDate.localeCompare(b.dueDate) || SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source] || a.id - b.id,
  );
}

/**
 * Every open reminder of the room, read once per request: the menu badge, the dashboard
 * and the deadlines page all ask for it while one page is being built. Callers must not
 * change the list (filter and sort copies of it).
 */
export const listAllReminders = cache(
  (db: Db, today: string): Promise<readonly Reminder[]> => listReminders(db, { today, horizonDays: null }),
);

/** How many reminders are overdue on `today`. */
export async function countOverdue(db: Db, today: string): Promise<number> {
  return (await listAllReminders(db, today)).filter((r) => r.overdue).length;
}

/**
 * Everything for the candidate's «Сроки» tab: ALL open manual deadlines of the
 * candidate (any status, any date, so each can be closed) plus the derived
 * document and passport reminders within a year. No manual item twice.
 */
export async function listCandidateReminders(db: Db, candidateId: number, today: string): Promise<Reminder[]> {
  const derived = (await listReminders(db, { today, horizonDays: 365, candidateId })).filter(
    (r) => r.source !== 'manual',
  );
  const rows = await db
    .select({ d: deadlines, userName: users.name, firstName: candidates.firstName, lastName: candidates.lastName })
    .from(deadlines)
    .innerJoin(candidates, and(eq(candidates.id, deadlines.candidateId), eq(candidates.roomId, db.roomId)))
    .leftJoin(users, eq(users.id, deadlines.assignedUserId))
    .where(and(eq(deadlines.roomId, db.roomId), eq(deadlines.candidateId, candidateId), isNull(deadlines.doneAt)));
  const manual: Reminder[] = rows.map(({ d, userName, firstName, lastName }) => {
    const daysLeft = daysBetween(today, d.dueDate);
    return {
      source: 'manual',
      id: d.id,
      candidateId,
      candidateName: `${firstName} ${lastName}`,
      title: d.title,
      dueDate: d.dueDate,
      dueTime: d.dueTime,
      notes: d.notes,
      assignedUserName: userName,
      daysLeft,
      overdue: daysLeft < 0,
    };
  });
  return [...manual, ...derived].sort(
    (a, b) => a.dueDate.localeCompare(b.dueDate) || SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source] || a.id - b.id,
  );
}
