import { and, desc, eq, gte, inArray, isNull, lte, or, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import type { Db } from '@/db';
import { ACTIVE_VACANCY_STATUSES, isVacancyActive, type EmploymentType, type RecruitmentDirection, type SalaryBasis, type VacancyStatus } from '@/db/enums';
import { auditLog, employers, placements, users, vacancies, vacancyCandidates, vacancyFiles, vacancyRecruiters } from '@/db/schema';
import { audit } from '@/features/housing/service';
import { today } from '@/lib/dates';
import { storage } from '@/lib/storage';
import { AppError } from '@/lib/action';
import { isAmountInRange, type Currency } from '@/lib/money';
import { PAGE_SIZE, paginate, type Paginated } from '@/lib/paginate';
import { extraRecruiters, recruiterIdsOf } from './recruiters';

export type Vacancy = typeof vacancies.$inferSelect;
/** A vacancy with all its recruiters (`responsibleUserId` is the first of them). */
export type VacancyDetails = Vacancy & { recruiterIds: number[] };
/** A vacancy plus the name of its employer and whether that employer is archived. */
export type VacancyListItem = VacancyDetails & {
  employerName: string;
  employerArchived: boolean;
  /** names of the responsible recruiters, separated by commas; null without any */
  responsibleName: string | null;
  /** name of the sales manager who took the vacancy from the client */
  acceptedByName: string | null;
};

export type VacancyInput = {
  employerId: number;
  title: string;
  location?: string | null;
  headcount?: number;
  /** Minor units; null/absent = salary not stated. */
  salaryMinor?: number | null;
  salaryCurrency?: Currency;
  defaultCommissionBps?: number | null;
  status?: VacancyStatus;
  notes?: string | null;
  /** `YYYY-MM-DD`; a new vacancy without it opens today */
  openedAt?: string | null;
  searchFrom?: string | null;
  searchUntil?: string | null;
  employmentType?: EmploymentType | null;
  schedule?: string | null;
  requirements?: string | null;
  duties?: string | null;
  conditions?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  /** upper bound of the salary, minor units in `salaryCurrency` */
  salaryMaxMinor?: number | null;
  salaryBasis?: SalaryBasis | null;
  recruitmentFeeMinor?: number | null;
  /** every recruiter of the vacancy; `responsibleUserId` is the short form for exactly one */
  recruiterIds?: number[];
  responsibleUserId?: number | null;
  result?: string | null;
  direction?: RecruitmentDirection | null;
  /** the sales manager who took the vacancy from the client */
  acceptedByUserId?: number | null;
  urgent?: boolean;
};

const text = (value: string | null | undefined) => value?.trim() || null;

/** The recruiters an input names, without repeats. */
function inputRecruiters(input: VacancyInput): number[] {
  return [...new Set(input.recruiterIds ?? (input.responsibleUserId == null ? [] : [input.responsibleUserId]))];
}

function toRow(input: VacancyInput) {
  return {
    openedAt: input.openedAt || null,
    searchFrom: input.searchFrom || null,
    searchUntil: input.searchUntil || null,
    employmentType: input.employmentType ?? null,
    schedule: text(input.schedule),
    requirements: text(input.requirements),
    duties: text(input.duties),
    conditions: text(input.conditions),
    contactName: text(input.contactName),
    contactPhone: text(input.contactPhone),
    salaryMaxMinor: input.salaryMaxMinor ?? null,
    salaryBasis: input.salaryBasis ?? null,
    recruitmentFeeMinor: input.recruitmentFeeMinor ?? null,
    responsibleUserId: inputRecruiters(input)[0] ?? null,
    result: text(input.result),
    direction: input.direction ?? null,
    acceptedByUserId: input.acceptedByUserId ?? null,
    urgent: input.urgent ?? false,
    employerId: input.employerId,
    title: input.title.trim(),
    location: input.location?.trim() || null,
    headcount: input.headcount ?? 1,
    salaryMinor: input.salaryMinor ?? null,
    salaryCurrency: input.salaryCurrency ?? 'MDL',
    defaultCommissionBps: input.defaultCommissionBps ?? null,
    status: input.status ?? ('new' as VacancyStatus),
    notes: input.notes?.trim() || null,
  };
}

function notFound(): never {
  throw new AppError('vacancies.errors.notFound');
}

/** Returns whether the employer is archived. */
async function requireEmployer(db: Db, employerId: number): Promise<boolean> {
  const [employer] = await db
    .select({ id: employers.id, archivedAt: employers.archivedAt })
    .from(employers)
    .where(and(eq(employers.id, employerId), eq(employers.roomId, db.roomId)));
  if (!employer) throw new AppError('vacancies.errors.employerNotFound', 'employerId');
  return employer.archivedAt !== null;
}

function employerArchived(): never {
  throw new AppError('vacancies.errors.employerArchived', 'employerId');
}

/** Amounts, ranges and the responsible person; throws on the first problem. */
async function checkInput(db: Db, input: VacancyInput): Promise<void> {
  for (const [value, field] of [
    [input.salaryMinor, 'salary'],
    [input.salaryMaxMinor, 'salaryMax'],
    [input.recruitmentFeeMinor, 'recruitmentFee'],
  ] as const) {
    if (value != null && !isAmountInRange(value)) throw new AppError('common.errors.amountTooLarge', field);
  }
  if (input.salaryMinor != null && input.salaryMaxMinor != null && input.salaryMaxMinor < input.salaryMinor) {
    throw new AppError('vacancies.errors.salaryRange', 'salaryMax');
  }
  if (input.searchFrom && input.searchUntil && input.searchUntil < input.searchFrom) {
    throw new AppError('vacancies.errors.searchRange', 'searchUntil');
  }
  for (const [userId, field] of [
    ...inputRecruiters(input).map((id) => [id, 'recruiterIds'] as const),
    [input.acceptedByUserId, 'acceptedByUserId'] as const,
  ]) {
    if (userId == null) continue;
    const [user] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), or(eq(users.roomId, db.roomId), isNull(users.roomId))));
    if (!user) throw new AppError('vacancies.errors.userNotFound', field);
  }
}

/** Fields whose change is written to the vacancy history with old and new value. */
const TRACKED = ['status', 'acceptedByUserId', 'direction', 'headcount', 'searchUntil', 'salaryMinor', 'salaryMaxMinor', 'urgent'] as const;

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Makes the recruiters besides the first exactly `userIds`. */
async function saveExtraRecruiters(tx: Tx, roomId: number, vacancyId: number, userIds: number[]): Promise<void> {
  await tx
    .delete(vacancyRecruiters)
    .where(and(eq(vacancyRecruiters.vacancyId, vacancyId), eq(vacancyRecruiters.roomId, roomId)));
  if (userIds.length) await tx.insert(vacancyRecruiters).values(userIds.map((userId) => ({ roomId, vacancyId, userId })));
}

export async function createVacancy(db: Db, input: VacancyInput, userId: number | null = null): Promise<VacancyDetails> {
  await checkInput(db, input);
  if (await requireEmployer(db, input.employerId)) employerArchived();
  const row = toRow(input);
  const recruiterIds = inputRecruiters(input);
  return db.transaction(async (tx) => {
    const [vacancy] = await tx
      .insert(vacancies)
      .values({ ...row, openedAt: row.openedAt ?? today(), roomId: db.roomId })
      .returning();
    await saveExtraRecruiters(tx, db.roomId, vacancy.id, recruiterIds.slice(1));
    await audit(tx, db.roomId, userId, 'vacancy', vacancy.id, 'created', {
      status: vacancy.status,
      recruiters: recruiterIds,
    });
    return { ...vacancy, recruiterIds };
  });
}

export async function updateVacancy(db: Db, id: number, input: VacancyInput, userId: number | null = null): Promise<VacancyDetails> {
  await checkInput(db, input);
  const archived = await requireEmployer(db, input.employerId);
  const [current] = await db
    .select()
    .from(vacancies)
    .where(and(eq(vacancies.id, id), eq(vacancies.roomId, db.roomId)));
  const reopened = (ACTIVE_VACANCY_STATUSES as readonly VacancyStatus[]).includes(toRow(input).status);
  // An archived employer's old vacancy stays editable, but cannot be reopened or gain an archived employer.
  if (archived && ((reopened && current && !(ACTIVE_VACANCY_STATUSES as readonly VacancyStatus[]).includes(current.status)) || (current && current.employerId !== input.employerId))) {
    employerArchived();
  }
  if (current && current.employerId !== input.employerId) {
    const [placement] = await db
      .select({ id: placements.id })
      .from(placements)
      .where(and(eq(placements.vacancyId, id), eq(placements.roomId, db.roomId)))
      .limit(1);
    if (placement) throw new AppError('vacancies.errors.employerLocked', 'employerId');
  }
  if (!current) notFound();
  // Responsible people may be replaced but never lost; old vacancies without them stay editable.
  if (current.acceptedByUserId !== null && input.acceptedByUserId == null) {
    throw new AppError('common.errors.required', 'acceptedByUserId');
  }
  const before = recruiterIdsOf(current, await extraRecruiters(db, id));
  const chosen = inputRecruiters(input);
  if (before.length && !chosen.length) throw new AppError('common.errors.required', 'recruiterIds');
  // Those who stay keep their order, so the first recruiter changes only when they are taken off.
  const recruiterIds = [...before.filter((r) => chosen.includes(r)), ...chosen.filter((r) => !before.includes(r))];
  const row = { ...toRow(input), responsibleUserId: recruiterIds[0] ?? null };
  return db.transaction(async (tx) => {
    const [vacancy] = await tx
      .update(vacancies)
      .set({ ...row, openedAt: row.openedAt ?? current.openedAt })
      .where(and(eq(vacancies.id, id), eq(vacancies.roomId, db.roomId)))
      .returning();
    if (recruiterIds.join() !== before.join()) {
      await saveExtraRecruiters(tx, db.roomId, id, recruiterIds.slice(1));
      await audit(tx, db.roomId, userId, 'vacancy', id, 'changed', { field: 'recruiters', from: before, to: recruiterIds });
    }
    for (const field of TRACKED) {
      if (current[field] !== vacancy[field]) {
        await audit(tx, db.roomId, userId, 'vacancy', id, field === 'status' ? 'status' : 'changed', {
          field,
          from: current[field],
          to: vacancy[field],
        });
      }
    }
    return { ...vacancy, recruiterIds };
  });
}

export async function getVacancy(db: Db, id: number): Promise<VacancyDetails | null> {
  const [vacancy] = await db
    .select()
    .from(vacancies)
    .where(and(eq(vacancies.id, id), eq(vacancies.roomId, db.roomId)));
  return vacancy ? { ...vacancy, recruiterIds: recruiterIdsOf(vacancy, await extraRecruiters(db, id)) } : null;
}

export type VacancyFilter = {
  employerId?: number;
  status?: VacancyStatus;
  q?: string;
  /** one of the vacancy's recruiters */
  userId?: number;
  /** who took the vacancy from the client */
  acceptedBy?: number;
  direction?: RecruitmentDirection;
  /** `1`: only active vacancies that have no responsible recruiter yet */
  unassigned?: boolean;
  /** only active vacancies marked urgent */
  urgent?: boolean;
  /** opened on or after / on or before, `YYYY-MM-DD` */
  from?: string;
  to?: string;
};

function matches(item: VacancyListItem, q: string): boolean {
  const text = [item.title, item.location, item.employerName].filter(Boolean).join('\n');
  return text.toLocaleLowerCase().includes(q);
}

/**
 * Newest first. `q` matches title, location and employer name,
 * case-insensitively for any alphabet. SQLite's LOWER/LIKE fold only ASCII,
 * so the text search runs in JS after the SQL filters.
 */
export async function listVacancies(db: Db, filter: VacancyFilter = {}): Promise<VacancyListItem[]> {
  const conditions: SQL[] = [eq(vacancies.roomId, db.roomId)];
  if (filter.employerId) conditions.push(eq(vacancies.employerId, filter.employerId));
  if (filter.status) conditions.push(eq(vacancies.status, filter.status));
  if (filter.userId) {
    const asExtra = db
      .select({ id: vacancyRecruiters.vacancyId })
      .from(vacancyRecruiters)
      .where(and(eq(vacancyRecruiters.roomId, db.roomId), eq(vacancyRecruiters.userId, filter.userId)));
    conditions.push(or(eq(vacancies.responsibleUserId, filter.userId), inArray(vacancies.id, asExtra))!);
  }
  if (filter.acceptedBy) conditions.push(eq(vacancies.acceptedByUserId, filter.acceptedBy));
  if (filter.direction) conditions.push(eq(vacancies.direction, filter.direction));
  if (filter.unassigned) conditions.push(isNull(vacancies.responsibleUserId));
  if (filter.urgent) conditions.push(eq(vacancies.urgent, true));
  if (filter.from) conditions.push(gte(vacancies.openedAt, filter.from));
  if (filter.to) conditions.push(lte(vacancies.openedAt, filter.to));
  const acceptedBy = alias(users, 'acceptedBy');

  const [extra, people, rows] = await Promise.all([
    extraRecruiters(db),
    db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(or(eq(users.roomId, db.roomId), isNull(users.roomId))),
    db
      .select({
        vacancy: vacancies,
        employerName: employers.name,
        employerArchivedAt: employers.archivedAt,
        acceptedByName: acceptedBy.name,
      })
      .from(vacancies)
      .innerJoin(employers, and(eq(employers.id, vacancies.employerId), eq(employers.roomId, db.roomId)))
      .leftJoin(acceptedBy, eq(acceptedBy.id, vacancies.acceptedByUserId))
      .where(and(...conditions))
      .orderBy(desc(vacancies.id)),
  ]);
  const nameOf = new Map(people.map((u) => [u.id, u.name]));

  const q = filter.q?.trim().toLocaleLowerCase();
  return rows
    .map((row) => ({ ...row, recruiterIds: recruiterIdsOf(row.vacancy, extra) }))
    .map(({ recruiterIds, ...row }) => ({
      ...row.vacancy,
      recruiterIds,
      employerName: row.employerName,
      employerArchived: row.employerArchivedAt !== null,
      responsibleName: recruiterIds.map((id) => nameOf.get(id) ?? `#${id}`).join(', ') || null,
      acceptedByName: row.acceptedByName,
    }))
    .filter((item) => !q || matches(item, q))
    .filter((item) => !(filter.unassigned || filter.urgent) || isVacancyActive(item.status));
}

export type VacancyPageFilter = VacancyFilter & { includeArchived?: boolean; page?: number };
export type VacancyPage = Paginated<VacancyListItem> & {
  /** Vacancies of archived employers matching the other filters but hidden because the switch is off. */
  hidden: number;
};

/** The vacancies list page: vacancies of archived employers only when `includeArchived`. */
export async function listVacanciesPage(db: Db, filter: VacancyPageFilter, pageSize = PAGE_SIZE): Promise<VacancyPage> {
  const { includeArchived, page = 1, ...rest } = filter;
  const all = await listVacancies(db, rest);
  const rows = includeArchived ? all : all.filter((v) => !v.employerArchived);
  return { ...paginate(rows, page, pageSize), hidden: all.length - rows.length };
}

/** Vacancies offered in the placement form: active ones of non-archived employers. */
export async function listVacancyOptions(db: Db): Promise<VacancyListItem[]> {
  return (await listVacancies(db)).filter(
    (v) => !v.employerArchived && (ACTIVE_VACANCY_STATUSES as readonly VacancyStatus[]).includes(v.status),
  );
}

/** Refuses while any placement points at the vacancy: close it instead. */
export async function deleteVacancy(db: Db, id: number): Promise<void> {
  const roomId = db.roomId;
  const removed = await db.transaction(async (tx) => {
    const [vacancy] = await tx
      .select({ id: vacancies.id })
      .from(vacancies)
      .where(and(eq(vacancies.id, id), eq(vacancies.roomId, roomId)));
    if (!vacancy) notFound();
    const [placement] = await tx
      .select({ id: placements.id })
      .from(placements)
      .where(and(eq(placements.vacancyId, id), eq(placements.roomId, roomId)))
      .limit(1);
    if (placement) throw new AppError('vacancies.errors.hasPlacements');
    const files = await tx
      .select({ storedPath: vacancyFiles.storedPath })
      .from(vacancyFiles)
      .where(and(eq(vacancyFiles.vacancyId, id), eq(vacancyFiles.roomId, roomId)));
    await tx.delete(vacancyCandidates).where(and(eq(vacancyCandidates.vacancyId, id), eq(vacancyCandidates.roomId, roomId)));
    await tx.delete(vacancyRecruiters).where(and(eq(vacancyRecruiters.vacancyId, id), eq(vacancyRecruiters.roomId, roomId)));
    await tx.delete(vacancyFiles).where(and(eq(vacancyFiles.vacancyId, id), eq(vacancyFiles.roomId, roomId)));
    await tx
      .delete(auditLog)
      .where(and(eq(auditLog.roomId, roomId), eq(auditLog.entity, 'vacancy'), eq(auditLog.entityId, id)));
    await tx.delete(vacancies).where(and(eq(vacancies.id, id), eq(vacancies.roomId, roomId)));
    return files;
  });
  for (const { storedPath } of removed) await storage.remove(storedPath).catch(() => {});
}
