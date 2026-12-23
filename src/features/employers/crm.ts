import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import type { Db } from '@/db';
import {
  type EmployerInteractionType,
  type EmployerInterest,
  type EmployerRefusalReason,
  type EmployerStatus,
  MANUAL_INTERACTION_TYPES,
  type OfferReaction,
  type RecruitmentDirection,
  RECRUITMENT_DIRECTIONS,
  isVacancyActive,
} from '@/db/enums';
import {
  employerInteractions,
  employerOffers,
  employers,
  placements,
  users,
  vacancies,
  vacancyCandidates,
} from '@/db/schema';
import {
  contentMatchesType,
  FILE_TOO_LARGE_ERROR,
  MAX_UPLOAD_BYTES,
  mimeTypeFor,
  sanitizeFileName,
} from '@/features/documents/files';
import { extraRecruiters, recruiterIdsOf } from '@/features/vacancies/recruiters';
import { AppError } from '@/lib/action';
import { dayOf, middayOf, today } from '@/lib/dates';
import { storage } from '@/lib/storage';

/*
 * Sales side of an employer: status, the history of every contact and the commercial
 * offers. Status changes and sent offers are written to the same history automatically,
 * so the card tells the whole story in one place.
 */

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export type Interaction = typeof employerInteractions.$inferSelect;
export type InteractionListItem = Interaction & { userName: string | null };
export type Offer = typeof employerOffers.$inferSelect;
export type OfferListItem = Offer & { userName: string | null };

/** Statuses after which no further sales contact is planned. */
const CLOSED_STATUSES: readonly EmployerStatus[] = ['refused', 'paused'];

async function requireEmployer(db: Db | Tx, roomId: number, employerId: number) {
  const [employer] = await db
    .select()
    .from(employers)
    .where(and(eq(employers.id, employerId), eq(employers.roomId, roomId)));
  if (!employer) throw new AppError('employers.errors.notFound');
  return employer;
}

async function requireUser(db: Db, userId: number, field: string) {
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), or(eq(users.roomId, db.roomId), isNull(users.roomId))));
  if (!user) throw new AppError('vacancies.errors.userNotFound', field);
}

async function writeEntry(
  tx: Tx,
  roomId: number,
  entry: {
    employerId: number;
    at: number;
    type: EmployerInteractionType;
    result: string;
    comment?: string | null;
    direction?: EmployerInterest | null;
    nextContactOn?: string | null;
    nextContactTime?: string | null;
    userId: number | null;
  },
) {
  const [row] = await tx
    .insert(employerInteractions)
    .values({
      roomId,
      employerId: entry.employerId,
      at: entry.at,
      type: entry.type,
      result: entry.result,
      comment: entry.comment?.trim() || null,
      direction: entry.direction ?? null,
      nextContactOn: entry.nextContactOn || null,
      nextContactTime: (entry.nextContactOn && entry.nextContactTime) || null,
      userId: entry.userId,
      createdAt: Date.now(),
    })
    .returning();
  return row;
}

/** Sets the status and writes it to the history; no-op entry is still written when only the date changes. */
async function setStatus(
  tx: Tx,
  roomId: number,
  employerId: number,
  status: EmployerStatus,
  userId: number | null,
  extra: { comment?: string | null; nextContactOn?: string | null; nextContactTime?: string | null } = {},
) {
  const now = Date.now();
  await tx
    .update(employers)
    .set({
      status,
      statusChangedAt: now,
      ...(status === 'refused' ? {} : { refusalReason: null, refusalComment: null }),
      ...(CLOSED_STATUSES.includes(status) ? { nextContactOn: null, nextContactTime: null } : {}),
      ...(extra.nextContactOn ? { nextContactOn: extra.nextContactOn, nextContactTime: extra.nextContactTime || null } : {}),
    })
    .where(and(eq(employers.id, employerId), eq(employers.roomId, roomId)));
  await writeEntry(tx, roomId, {
    employerId,
    at: now,
    type: 'status',
    result: status,
    comment: extra.comment,
    nextContactOn: extra.nextContactOn,
    nextContactTime: extra.nextContactTime,
    userId,
  });
}

export type StatusInput = {
  employerId: number;
  status: EmployerStatus;
  nextContactOn?: string | null;
  /** `HH:MM`, only with a date */
  nextContactTime?: string | null;
  refusalReason?: EmployerRefusalReason | null;
  refusalComment?: string | null;
  comment?: string | null;
};

/**
 * Changes the employer's status. `callback` needs the date of the next contact;
 * `refused` needs a reason (and a comment when the reason is `other`).
 */
export async function changeEmployerStatus(db: Db, input: StatusInput, userId: number | null = null): Promise<void> {
  const roomId = db.roomId;
  if (input.status === 'callback' && !input.nextContactOn) {
    throw new AppError('employers.errors.nextContactRequired', 'nextContactOn');
  }
  if (input.nextContactOn && input.nextContactOn < today()) {
    throw new AppError('employers.errors.nextContactPast', 'nextContactOn');
  }
  if (input.status === 'refused') {
    if (!input.refusalReason) throw new AppError('employers.errors.refusalReasonRequired', 'refusalReason');
    if (input.refusalReason === 'other' && !input.refusalComment?.trim()) {
      throw new AppError('employers.errors.refusalCommentRequired', 'refusalComment');
    }
  }
  await db.transaction(async (tx) => {
    const employer = await requireEmployer(tx, roomId, input.employerId);
    if (employer.archivedAt !== null) throw new AppError('employers.errors.archived');
    await setStatus(tx, roomId, input.employerId, input.status, userId, {
      comment: input.status === 'refused' ? input.refusalComment : input.comment,
      nextContactOn: CLOSED_STATUSES.includes(input.status) ? null : input.nextContactOn,
      nextContactTime: CLOSED_STATUSES.includes(input.status) ? null : input.nextContactTime,
    });
    if (input.status === 'refused') {
      await tx
        .update(employers)
        .set({ refusalReason: input.refusalReason ?? null, refusalComment: input.refusalComment?.trim() || null })
        .where(and(eq(employers.id, input.employerId), eq(employers.roomId, roomId)));
    }
  });
}

/** Statuses a first contact moves forward from. */
const BEFORE_FIRST_CONTACT: readonly EmployerStatus[] = ['new'];
/** Statuses an offer moves to `offer_sent`. */
const BEFORE_OFFER: readonly EmployerStatus[] = ['new', 'first_contact', 'interested', 'callback', 'prospect'];

/** After any contact: the first contact date when empty, and `new` → `first_contact`. */
async function afterContact(tx: Tx, roomId: number, employerId: number, on: string, userId: number | null, nextStatus?: EmployerStatus) {
  const employer = await requireEmployer(tx, roomId, employerId);
  if (!employer.firstContactOn || on < employer.firstContactOn) {
    await tx
      .update(employers)
      .set({ firstContactOn: on })
      .where(and(eq(employers.id, employerId), eq(employers.roomId, roomId)));
  }
  if (nextStatus && nextStatus !== employer.status) {
    await setStatus(tx, roomId, employerId, nextStatus, userId);
  } else if (BEFORE_FIRST_CONTACT.includes(employer.status)) {
    await setStatus(tx, roomId, employerId, 'first_contact', userId);
  }
}

export type InteractionInput = {
  employerId: number;
  /** ms */
  at: number;
  type: Exclude<EmployerInteractionType, 'status'>;
  direction?: EmployerInterest | null;
  result: string;
  comment?: string | null;
  nextContactOn?: string | null;
  /** `HH:MM`, only with a date */
  nextContactTime?: string | null;
  /** the manager who did it; defaults to the one who writes it down */
  userId?: number | null;
};

/** Writes a contact to the history; its next date becomes the employer's next contact. */
export async function addInteraction(db: Db, input: InteractionInput, authorId: number | null = null): Promise<Interaction> {
  const roomId = db.roomId;
  const result = input.result.trim();
  if (!result) throw new AppError('employers.errors.resultRequired', 'result');
  if (input.at > Date.now() + 5 * 60_000) throw new AppError('employers.errors.atFuture', 'at');
  const on = dayOf(input.at);
  if (input.nextContactOn && input.nextContactOn < on) {
    throw new AppError('employers.errors.nextBeforeContact', 'nextContactOn');
  }
  const userId = input.userId ?? authorId;
  if (input.userId) await requireUser(db, input.userId, 'userId');
  return db.transaction(async (tx) => {
    const employer = await requireEmployer(tx, roomId, input.employerId);
    if (employer.archivedAt !== null) throw new AppError('employers.errors.archived');
    const row = await writeEntry(tx, roomId, { ...input, result, userId });
    await afterContact(tx, roomId, input.employerId, on, userId);
    // The latest entry plans the next contact; an older entry written later does not override it.
    const [latest] = await tx
      .select({ id: employerInteractions.id })
      .from(employerInteractions)
      .where(
        and(
          eq(employerInteractions.roomId, roomId),
          eq(employerInteractions.employerId, input.employerId),
          inArray(employerInteractions.type, MANUAL_INTERACTION_TYPES),
        ),
      )
      .orderBy(desc(employerInteractions.at), desc(employerInteractions.id))
      .limit(1);
    if (latest?.id === row.id && !CLOSED_STATUSES.includes(employer.status)) {
      await tx
        .update(employers)
        .set({ nextContactOn: input.nextContactOn || null, nextContactTime: (input.nextContactOn && input.nextContactTime) || null })
        .where(and(eq(employers.id, input.employerId), eq(employers.roomId, roomId)));
    }
    return row;
  });
}

/** Removes a manager's entry; automatic entries (offers, status changes) stay. */
export async function deleteInteraction(db: Db, id: number): Promise<void> {
  const deleted = await db
    .delete(employerInteractions)
    .where(
      and(
        eq(employerInteractions.id, id),
        eq(employerInteractions.roomId, db.roomId),
        inArray(employerInteractions.type, MANUAL_INTERACTION_TYPES),
      ),
    )
    .returning({ id: employerInteractions.id });
  if (deleted.length === 0) throw new AppError('employers.errors.entryNotFound');
}

/** Newest first. */
export async function listInteractions(db: Db, employerId: number): Promise<InteractionListItem[]> {
  const rows = await db
    .select({ entry: employerInteractions, userName: users.name })
    .from(employerInteractions)
    .leftJoin(users, eq(users.id, employerInteractions.userId))
    .where(and(eq(employerInteractions.roomId, db.roomId), eq(employerInteractions.employerId, employerId)))
    .orderBy(desc(employerInteractions.at), desc(employerInteractions.id));
  return rows.map((r) => ({ ...r.entry, userName: r.userName }));
}

/* Commercial offers */

export type OfferInput = {
  employerId: number;
  title: string;
  direction?: EmployerInterest | null;
  /** `YYYY-MM-DD` */
  sentOn: string;
  comment?: string | null;
};

/**
 * Saves a sent offer (with its file, if any), writes "offer sent" to the history and moves
 * an employer that has not had an offer yet to `offer_sent`.
 */
export async function addOffer(
  db: Db,
  input: OfferInput,
  file: { fileName: string; bytes: Uint8Array } | null,
  userId: number | null = null,
): Promise<Offer> {
  const roomId = db.roomId;
  const title = input.title.trim();
  if (!title) throw new AppError('employers.errors.offerTitleRequired', 'title');
  if (input.sentOn > today()) throw new AppError('employers.errors.dateFuture', 'sentOn');
  const employer = await requireEmployer(db, roomId, input.employerId);
  if (employer.archivedAt !== null) throw new AppError('employers.errors.archived');
  let stored: { fileName: string; storedPath: string; mimeType: string; sizeBytes: number } | null = null;
  if (file) {
    const fileName = sanitizeFileName(file.fileName);
    const mimeType = mimeTypeFor(fileName);
    if (!mimeType) throw new AppError('documents.errors.fileType', 'file');
    if (file.bytes.byteLength === 0) throw new AppError('documents.errors.fileEmpty', 'file');
    if (file.bytes.byteLength > MAX_UPLOAD_BYTES) throw new AppError(FILE_TOO_LARGE_ERROR, 'file');
    if (!contentMatchesType(mimeType, file.bytes)) throw new AppError('documents.errors.contentMismatch', 'file');
    const { storedPath } = await storage.saveEmployer(fileName, file.bytes);
    stored = { fileName, storedPath, mimeType, sizeBytes: file.bytes.byteLength };
  }
  try {
    return await db.transaction(async (tx) => {
      const now = Date.now();
      const [offer] = await tx
        .insert(employerOffers)
        .values({
          roomId,
          employerId: input.employerId,
          title,
          direction: input.direction ?? null,
          sentOn: input.sentOn,
          reactionComment: input.comment?.trim() || null,
          ...stored,
          userId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      // Today's offer is recorded at the moment it is written down; an earlier one at noon of its day.
      const at = input.sentOn === today() ? now : middayOf(input.sentOn);
      await writeEntry(tx, roomId, {
        employerId: input.employerId,
        at,
        type: 'offer',
        result: title,
        comment: input.comment,
        direction: input.direction,
        userId,
      });
      const fresh = await requireEmployer(tx, roomId, input.employerId);
      await afterContact(
        tx,
        roomId,
        input.employerId,
        input.sentOn,
        userId,
        BEFORE_OFFER.includes(fresh.status) ? 'offer_sent' : undefined,
      );
      return offer;
    });
  } catch (error) {
    if (stored) await storage.remove(stored.storedPath).catch(() => {});
    throw error;
  }
}

export type OfferReactionInput = {
  id: number;
  reaction: OfferReaction;
  reactionComment?: string | null;
  agreedTerms?: string | null;
};

/**
 * Records the client's reaction. A first answer moves `offer_sent` to `awaiting`/`interested`;
 * an accepted offer makes the employer a client. The history gets an entry either way.
 */
export async function updateOfferReaction(db: Db, input: OfferReactionInput, userId: number | null = null): Promise<Offer> {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(employerOffers)
      .where(and(eq(employerOffers.id, input.id), eq(employerOffers.roomId, roomId)));
    if (!current) throw new AppError('employers.errors.offerNotFound');
    const [offer] = await tx
      .update(employerOffers)
      .set({
        reaction: input.reaction,
        reactionComment: input.reactionComment?.trim() || null,
        agreedTerms: input.agreedTerms?.trim() || null,
        updatedAt: Date.now(),
      })
      .where(and(eq(employerOffers.id, input.id), eq(employerOffers.roomId, roomId)))
      .returning();
    if (current.reaction === input.reaction) return offer;
    const employer = await requireEmployer(tx, roomId, current.employerId);
    const next: Partial<Record<OfferReaction, EmployerStatus>> = {
      considering: 'awaiting',
      interested: 'interested',
      negotiating: 'interested',
      accepted: 'client',
    };
    const target = next[input.reaction];
    const moveFrom: readonly EmployerStatus[] = ['new', 'first_contact', 'offer_sent', 'awaiting', 'interested', 'callback'];
    if (target && target !== employer.status && moveFrom.includes(employer.status) && employer.archivedAt === null) {
      await setStatus(tx, roomId, current.employerId, target, userId, { comment: current.title });
    }
    return offer;
  });
}

export async function getOffer(db: Db, id: number): Promise<Offer | null> {
  const [row] = await db
    .select()
    .from(employerOffers)
    .where(and(eq(employerOffers.id, id), eq(employerOffers.roomId, db.roomId)));
  return row ?? null;
}

export async function deleteOffer(db: Db, id: number): Promise<void> {
  const [row] = await db
    .delete(employerOffers)
    .where(and(eq(employerOffers.id, id), eq(employerOffers.roomId, db.roomId)))
    .returning();
  if (!row) throw new AppError('employers.errors.offerNotFound');
  if (row.storedPath) await storage.remove(row.storedPath).catch(() => {});
}

/** Newest first. */
export async function listOffers(db: Db, employerId: number): Promise<OfferListItem[]> {
  const rows = await db
    .select({ offer: employerOffers, userName: users.name })
    .from(employerOffers)
    .leftJoin(users, eq(users.id, employerOffers.userId))
    .where(and(eq(employerOffers.roomId, db.roomId), eq(employerOffers.employerId, employerId)))
    .orderBy(desc(employerOffers.sentOn), desc(employerOffers.id));
  return rows.map((r) => ({ ...r.offer, userName: r.userName }));
}

/** Accepted offers with their agreed terms: what the recruiter needs to know. */
export async function agreedOffers(db: Db, employerId: number): Promise<Offer[]> {
  return (await listOffers(db, employerId)).filter((o) => o.reaction === 'accepted' || o.agreedTerms);
}

/* Per-direction summary */

export type DirectionCounts = {
  /** people still needed: headcount of active vacancies */
  needed: number;
  openVacancies: number;
  closedVacancies: number;
  /** candidates attached to the vacancies */
  found: number;
  /** shown to the client (sent, interview, approved, hired) */
  presented: number;
  /** approved by the client or with an agreed placement */
  agreed: number;
  /** actually working or worked */
  hired: number;
};
export type DirectionSummary = Record<RecruitmentDirection | 'unset', DirectionCounts>;

const PRESENTED_STAGES = ['sent_to_client', 'interview', 'approved', 'hired'];
const AGREED_STAGES = ['approved', 'hired'];

export function emptyCounts(): DirectionCounts {
  return { needed: 0, openVacancies: 0, closedVacancies: 0, found: 0, presented: 0, agreed: 0, hired: 0 };
}

export type VacancyCounts = {
  id: number;
  direction: RecruitmentDirection | null;
  /** empty = not handed over to a recruiter */
  recruiterIds: number[];
  openedAt: string | null;
  counts: DirectionCounts;
};

/**
 * Recruitment counts of each vacancy (of one employer or the whole room; with `from`/`to` only
 * vacancies opened in that period). A candidate counts once per vacancy.
 */
export async function vacancyCounts(
  db: Db,
  filter: { employerId?: number; from?: string; to?: string } = {},
): Promise<VacancyCounts[]> {
  const roomId = db.roomId;
  const vacancyWhere = filter.employerId
    ? and(eq(vacancies.roomId, roomId), eq(vacancies.employerId, filter.employerId))
    : eq(vacancies.roomId, roomId);
  const [vacancyRows, extra, pairs, placementRows] = await Promise.all([
    db
      .select({
        id: vacancies.id,
        direction: vacancies.direction,
        status: vacancies.status,
        headcount: vacancies.headcount,
        responsibleUserId: vacancies.responsibleUserId,
        openedAt: vacancies.openedAt,
      })
      .from(vacancies)
      .where(vacancyWhere),
    extraRecruiters(db),
    db
      .select({ vacancyId: vacancyCandidates.vacancyId, candidateId: vacancyCandidates.candidateId, stage: vacancyCandidates.stage })
      .from(vacancyCandidates)
      .where(eq(vacancyCandidates.roomId, roomId)),
    db
      .select({ vacancyId: placements.vacancyId, candidateId: placements.candidateId, status: placements.status })
      .from(placements)
      .where(eq(placements.roomId, roomId)),
  ]);
  const inPeriod = (date: string | null) =>
    (!filter.from && !filter.to) || (date !== null && (!filter.from || date >= filter.from) && (!filter.to || date <= filter.to));
  const result = new Map<number, VacancyCounts>();
  for (const v of vacancyRows) {
    if (!inPeriod(v.openedAt)) continue;
    const counts = emptyCounts();
    if (isVacancyActive(v.status)) {
      counts.openVacancies = 1;
      counts.needed = v.headcount;
    } else counts.closedVacancies = 1;
    result.set(v.id, { id: v.id, direction: v.direction, recruiterIds: recruiterIdsOf(v, extra), openedAt: v.openedAt, counts });
  }
  // A candidate counts once per vacancy; one with a placement was found and shown to the
  // client even when the vacancy pipeline has no row for them.
  const found = new Set<string>();
  const presented = new Set<string>();
  const agreed = new Set<string>();
  const hired = new Set<string>();
  for (const p of pairs) {
    if (!result.has(p.vacancyId)) continue;
    const key = `${p.vacancyId}:${p.candidateId}`;
    found.add(key);
    if (PRESENTED_STAGES.includes(p.stage)) presented.add(key);
    if (AGREED_STAGES.includes(p.stage)) agreed.add(key);
  }
  for (const p of placementRows) {
    if (!result.has(p.vacancyId) || p.status === 'cancelled') continue;
    const key = `${p.vacancyId}:${p.candidateId}`;
    found.add(key);
    presented.add(key);
    agreed.add(key);
    if (p.status === 'working' || p.status === 'ended') hired.add(key);
  }
  const bump = (keys: Set<string>, field: 'found' | 'presented' | 'agreed' | 'hired') => {
    for (const key of keys) result.get(Number(key.split(':')[0]))!.counts[field] += 1;
  };
  bump(found, 'found');
  bump(presented, 'presented');
  bump(agreed, 'agreed');
  bump(hired, 'hired');
  return [...result.values()];
}

export function addCounts(into: DirectionCounts, from: DirectionCounts): void {
  for (const key of Object.keys(into) as (keyof DirectionCounts)[]) into[key] += from[key];
}

/** Sums vacancy counts by direction (`unset` for older vacancies without one). */
export function sumByDirection(rows: VacancyCounts[]): DirectionSummary {
  const summary = Object.fromEntries([...RECRUITMENT_DIRECTIONS, 'unset'].map((d) => [d, emptyCounts()])) as DirectionSummary;
  for (const row of rows) addCounts(summary[row.direction ?? 'unset'], row.counts);
  return summary;
}

/**
 * Recruitment results by direction (local / foreign, `unset` for older vacancies), for one
 * employer or the whole room.
 */
export async function directionSummary(
  db: Db,
  filter: { employerId?: number; from?: string; to?: string } = {},
): Promise<DirectionSummary> {
  return sumByDirection(await vacancyCounts(db, filter));
}
