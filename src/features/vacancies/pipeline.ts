import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { cache } from 'react';
import type { Db } from '@/db';
import {
  ACTIVE_VACANCY_STATUSES,
  type PlacementStatus,
  type VacancyCandidateStage,
  type VacancyStatus,
} from '@/db/enums';
import { auditLog, candidates, employers, users, vacancies, vacancyCandidates, vacancyFiles } from '@/db/schema';
import { FILE_TOO_LARGE_ERROR, MAX_UPLOAD_BYTES, contentMatchesType, mimeTypeFor, sanitizeFileName } from '@/features/documents/files';
import { audit } from '@/features/housing/service';
import { AppError } from '@/lib/action';
import { daysBetween } from '@/lib/dates';
import { storage } from '@/lib/storage';

/*
 * The work on one vacancy: the candidates considered for it with their stage and the
 * client's feedback, its files, and its history (rows of `auditLog` with entity `vacancy`).
 */

async function requireVacancy(db: Db, vacancyId: number) {
  const [vacancy] = await db
    .select({ id: vacancies.id, status: vacancies.status })
    .from(vacancies)
    .where(and(eq(vacancies.id, vacancyId), eq(vacancies.roomId, db.roomId)));
  if (!vacancy) throw new AppError('vacancies.errors.notFound');
  return vacancy;
}

/* ---------- candidates of a vacancy ---------- */

export type VacancyCandidate = typeof vacancyCandidates.$inferSelect & { candidateName: string };

export async function listVacancyCandidates(db: Db, vacancyId: number): Promise<VacancyCandidate[]> {
  const rows = await db
    .select({ row: vacancyCandidates, firstName: candidates.firstName, lastName: candidates.lastName })
    .from(vacancyCandidates)
    .innerJoin(candidates, and(eq(candidates.id, vacancyCandidates.candidateId), eq(candidates.roomId, db.roomId)))
    .where(and(eq(vacancyCandidates.vacancyId, vacancyId), eq(vacancyCandidates.roomId, db.roomId)))
    .orderBy(asc(vacancyCandidates.createdAt), asc(vacancyCandidates.id));
  return rows.map((r) => ({ ...r.row, candidateName: `${r.firstName} ${r.lastName}` }));
}

export async function addVacancyCandidate(
  db: Db,
  vacancyId: number,
  candidateId: number,
  userId: number | null = null,
): Promise<VacancyCandidate> {
  await requireVacancy(db, vacancyId);
  const [candidate] = await db
    .select({ id: candidates.id, firstName: candidates.firstName, lastName: candidates.lastName })
    .from(candidates)
    .where(and(eq(candidates.id, candidateId), eq(candidates.roomId, db.roomId)));
  if (!candidate) throw new AppError('vacancies.errors.candidateNotFound', 'candidateId');
  const [existing] = await db
    .select({ id: vacancyCandidates.id })
    .from(vacancyCandidates)
    .where(
      and(
        eq(vacancyCandidates.vacancyId, vacancyId),
        eq(vacancyCandidates.candidateId, candidateId),
        eq(vacancyCandidates.roomId, db.roomId),
      ),
    );
  if (existing) throw new AppError('vacancies.errors.candidateAlreadyAdded', 'candidateId');
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(vacancyCandidates)
      .values({ roomId: db.roomId, vacancyId, candidateId, addedByUserId: userId })
      .returning();
    await audit(tx, db.roomId, userId, 'vacancy', vacancyId, 'candidate_added', { candidateId });
    return { ...row, candidateName: `${candidate.firstName} ${candidate.lastName}` };
  });
}

/** Moves the candidate to another stage and/or writes the client's feedback; both go to the history. */
export async function updateVacancyCandidate(
  db: Db,
  id: number,
  input: { stage: VacancyCandidateStage; clientFeedback?: string | null },
  userId: number | null = null,
): Promise<void> {
  const [current] = await db
    .select()
    .from(vacancyCandidates)
    .where(and(eq(vacancyCandidates.id, id), eq(vacancyCandidates.roomId, db.roomId)));
  if (!current) throw new AppError('vacancies.errors.candidateNotFound');
  const feedback = input.clientFeedback?.trim() || null;
  if (current.stage === input.stage && current.clientFeedback === feedback) return;
  await db.transaction(async (tx) => {
    await tx
      .update(vacancyCandidates)
      .set({ stage: input.stage, clientFeedback: feedback, updatedAt: Date.now() })
      .where(and(eq(vacancyCandidates.id, id), eq(vacancyCandidates.roomId, db.roomId)));
    if (current.stage !== input.stage) {
      await audit(tx, db.roomId, userId, 'vacancy', current.vacancyId, 'candidate_stage', {
        candidateId: current.candidateId,
        from: current.stage,
        to: input.stage,
      });
    }
    if (current.clientFeedback !== feedback && feedback) {
      await audit(tx, db.roomId, userId, 'vacancy', current.vacancyId, 'feedback', {
        candidateId: current.candidateId,
        text: feedback,
      });
    }
  });
}

export async function removeVacancyCandidate(db: Db, id: number, userId: number | null = null): Promise<void> {
  const [current] = await db
    .select()
    .from(vacancyCandidates)
    .where(and(eq(vacancyCandidates.id, id), eq(vacancyCandidates.roomId, db.roomId)));
  if (!current) throw new AppError('vacancies.errors.candidateNotFound');
  await db.transaction(async (tx) => {
    await tx.delete(vacancyCandidates).where(and(eq(vacancyCandidates.id, id), eq(vacancyCandidates.roomId, db.roomId)));
    await audit(tx, db.roomId, userId, 'vacancy', current.vacancyId, 'candidate_removed', {
      candidateId: current.candidateId,
    });
  });
}

/** Counts of the candidates of a vacancy by stage. */
export function stageCounts(rows: { stage: VacancyCandidateStage }[]): Partial<Record<VacancyCandidateStage, number>> {
  const counts: Partial<Record<VacancyCandidateStage, number>> = {};
  for (const r of rows) counts[r.stage] = (counts[r.stage] ?? 0) + 1;
  return counts;
}

/**
 * How many people the vacancy has hired: marked «hired» on the vacancy or employed through it
 * (a cancelled placement does not count). A person with both counts once.
 */
export function hiredCount(
  rows: { candidateId: number; stage: VacancyCandidateStage }[],
  placed: { candidateId: number; status: PlacementStatus }[],
): number {
  return new Set([
    ...rows.filter((r) => r.stage === 'hired').map((r) => r.candidateId),
    ...placed.filter((p) => p.status !== 'cancelled').map((p) => p.candidateId),
  ]).size;
}

/* ---------- files ---------- */

export type VacancyFile = typeof vacancyFiles.$inferSelect;

export async function listVacancyFiles(db: Db, vacancyId: number): Promise<VacancyFile[]> {
  return db
    .select()
    .from(vacancyFiles)
    .where(and(eq(vacancyFiles.vacancyId, vacancyId), eq(vacancyFiles.roomId, db.roomId)))
    .orderBy(desc(vacancyFiles.id));
}

/** Checks the file like a candidate's document (type, size, content) and keeps it. */
export async function addVacancyFile(
  db: Db,
  vacancyId: number,
  file: { fileName: string; bytes: Uint8Array },
  userId: number | null = null,
): Promise<VacancyFile> {
  await requireVacancy(db, vacancyId);
  const fileName = sanitizeFileName(file.fileName);
  const mimeType = mimeTypeFor(fileName);
  if (!mimeType) throw new AppError('documents.errors.fileType', 'file');
  if (file.bytes.byteLength === 0) throw new AppError('documents.errors.fileEmpty', 'file');
  if (file.bytes.byteLength > MAX_UPLOAD_BYTES) throw new AppError(FILE_TOO_LARGE_ERROR, 'file');
  if (!contentMatchesType(mimeType, file.bytes)) throw new AppError('documents.errors.contentMismatch', 'file');
  const { storedPath } = await storage.saveVacancy(fileName, file.bytes);
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(vacancyFiles)
        .values({
          roomId: db.roomId,
          vacancyId,
          fileName,
          storedPath,
          mimeType,
          sizeBytes: file.bytes.byteLength,
          uploadedByUserId: userId,
        })
        .returning();
      await audit(tx, db.roomId, userId, 'vacancy', vacancyId, 'file_added', { fileName });
      return row;
    });
  } catch (error) {
    await storage.remove(storedPath).catch(() => {});
    throw error;
  }
}

export async function getVacancyFile(db: Db, id: number): Promise<VacancyFile | null> {
  const [row] = await db
    .select()
    .from(vacancyFiles)
    .where(and(eq(vacancyFiles.id, id), eq(vacancyFiles.roomId, db.roomId)));
  return row ?? null;
}

export async function deleteVacancyFile(db: Db, id: number, userId: number | null = null): Promise<number> {
  const file = await getVacancyFile(db, id);
  if (!file) throw new AppError('vacancies.errors.fileNotFound');
  await db.transaction(async (tx) => {
    await tx.delete(vacancyFiles).where(and(eq(vacancyFiles.id, id), eq(vacancyFiles.roomId, db.roomId)));
    await audit(tx, db.roomId, userId, 'vacancy', file.vacancyId, 'file_removed', { fileName: file.fileName });
  });
  await storage.remove(file.storedPath).catch(() => {});
  return file.vacancyId;
}

/* ---------- history ---------- */

export type VacancyHistoryItem = {
  id: number;
  at: number;
  userName: string | null;
  action: string;
  data: Record<string, unknown>;
  /** for entries about a candidate */
  candidateName: string | null;
};

/** The vacancy's history, newest first. */
export async function listVacancyHistory(db: Db, vacancyId: number): Promise<VacancyHistoryItem[]> {
  const rows = await db
    .select({ log: auditLog, userName: users.name })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.userId))
    .where(and(eq(auditLog.roomId, db.roomId), eq(auditLog.entity, 'vacancy'), eq(auditLog.entityId, vacancyId)))
    .orderBy(desc(auditLog.at), desc(auditLog.id));
  const items = rows.map((r) => ({
    id: r.log.id,
    at: r.log.at,
    userName: r.userName,
    action: r.log.action,
    data: (r.log.data ? JSON.parse(r.log.data) : {}) as Record<string, unknown>,
  }));
  const ids = [...new Set(items.map((i) => i.data.candidateId).filter((v): v is number => typeof v === 'number'))];
  const names = new Map<number, string>();
  if (ids.length) {
    const people = await db
      .select({ id: candidates.id, firstName: candidates.firstName, lastName: candidates.lastName })
      .from(candidates)
      .where(and(eq(candidates.roomId, db.roomId), inArray(candidates.id, ids)));
    for (const p of people) names.set(p.id, `${p.firstName} ${p.lastName}`);
  }
  return items.map((i) => ({
    ...i,
    candidateName: typeof i.data.candidateId === 'number' ? (names.get(i.data.candidateId) ?? null) : null,
  }));
}

/* ---------- reminders ---------- */

/** A vacancy is "open too long" after this many days since it was opened. */
export const STALE_VACANCY_DAYS = 30;

export type StaleVacancy = {
  id: number;
  title: string;
  employerName: string;
  status: VacancyStatus;
  /** days since `openedAt`, when known */
  openDays: number | null;
  /** `searchUntil` when it has passed */
  overdueSince: string | null;
};

/**
 * Active vacancies of non-archived employers that are open longer than `days`, or whose
 * search period has ended; the longest open first.
 */
export const listStaleVacancies = cache(findStaleVacancies);

/** Read once per page: the dashboard asks for it twice. */
async function findStaleVacancies(db: Db, today: string, days = STALE_VACANCY_DAYS): Promise<StaleVacancy[]> {
  const rows = await db
    .select({
      id: vacancies.id,
      title: vacancies.title,
      status: vacancies.status,
      openedAt: vacancies.openedAt,
      searchUntil: vacancies.searchUntil,
      employerName: employers.name,
      employerArchivedAt: employers.archivedAt,
    })
    .from(vacancies)
    .innerJoin(employers, and(eq(employers.id, vacancies.employerId), eq(employers.roomId, db.roomId)))
    .where(and(eq(vacancies.roomId, db.roomId), inArray(vacancies.status, ACTIVE_VACANCY_STATUSES)));
  return rows
    .filter((r) => r.employerArchivedAt === null)
    .map((r) => ({
      id: r.id,
      title: r.title,
      employerName: r.employerName,
      status: r.status,
      openDays: r.openedAt ? daysBetween(r.openedAt, today) : null,
      overdueSince: r.searchUntil && r.searchUntil < today ? r.searchUntil : null,
    }))
    .filter((r) => r.overdueSince !== null || (r.openDays !== null && r.openDays > days))
    .sort((a, b) => (b.openDays ?? 0) - (a.openDays ?? 0) || a.id - b.id);
}
