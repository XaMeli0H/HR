import { and, count, desc, eq, inArray, isNull } from 'drizzle-orm';
import { ACTIVE_VACANCY_STATUSES } from '@/db/enums';
import type { Db } from '@/db';
import { employers, placements, vacancies } from '@/db/schema';
import { ACTIVE_PLACEMENT_STATUSES } from '@/features/placements/service';
import { AppError } from '@/lib/action';
import { PAGE_SIZE, paginate, type Paginated } from '@/lib/paginate';

export type Employer = typeof employers.$inferSelect;
/** An employer plus how many vacancies it has. */
export type EmployerListItem = Employer & { vacancyCount: number };

const OPTIONAL_FIELDS = ['idno', 'address', 'contactName', 'contactPhone', 'contactEmail', 'notes'] as const;

export type EmployerInput = { name: string } & { [K in (typeof OPTIONAL_FIELDS)[number]]?: string | null };

/** Trims the text fields; empty optional fields become null. */
function toRow(input: EmployerInput) {
  const row = { name: input.name.trim() } as Pick<Employer, 'name' | (typeof OPTIONAL_FIELDS)[number]>;
  for (const field of OPTIONAL_FIELDS) row[field] = input[field]?.trim() || null;
  return row;
}

function notFound(): never {
  throw new AppError('employers.errors.notFound');
}

export async function createEmployer(db: Db, input: EmployerInput): Promise<Employer> {
  const [employer] = await db
    .insert(employers)
    .values({ ...toRow(input), roomId: db.roomId, createdAt: Date.now() })
    .returning();
  return employer;
}

export async function updateEmployer(db: Db, id: number, input: EmployerInput): Promise<Employer> {
  const [employer] = await db
    .update(employers)
    .set(toRow(input))
    .where(and(eq(employers.id, id), eq(employers.roomId, db.roomId)))
    .returning();
  return employer ?? notFound();
}

export async function getEmployer(db: Db, id: number): Promise<Employer | null> {
  const [employer] = await db
    .select()
    .from(employers)
    .where(and(eq(employers.id, id), eq(employers.roomId, db.roomId)));
  return employer ?? null;
}

function matches(employer: Employer, q: string): boolean {
  const text = [employer.name, employer.idno, employer.contactName].filter(Boolean).join('\n');
  return text.toLocaleLowerCase().includes(q);
}

/**
 * Newest first. `q` matches name, IDNO and contact person, case-insensitively
 * for any alphabet. SQLite's LOWER/LIKE fold only ASCII, so the text search
 * runs in JS after the query.
 */
export async function listEmployers(db: Db, filter: { q?: string } = {}): Promise<EmployerListItem[]> {
  const rows = await db
    .select({ employer: employers, vacancyCount: count(vacancies.id) })
    .from(employers)
    .leftJoin(vacancies, and(eq(vacancies.employerId, employers.id), eq(vacancies.roomId, db.roomId)))
    .where(eq(employers.roomId, db.roomId))
    .groupBy(employers.id)
    .orderBy(desc(employers.createdAt), desc(employers.id));

  const q = filter.q?.trim().toLocaleLowerCase();
  return rows
    .filter((row) => !q || matches(row.employer, q))
    .map((row) => ({ ...row.employer, vacancyCount: Number(row.vacancyCount) }));
}

export type EmployerPageFilter = { q?: string; includeArchived?: boolean; page?: number };
export type EmployerPage = Paginated<EmployerListItem> & {
  /** Archived employers matching the search but hidden because the switch is off. */
  hidden: number;
};

/** The employers list page: archived employers only when `includeArchived`, plus how many are hidden. */
export async function listEmployersPage(db: Db, filter: EmployerPageFilter, pageSize = PAGE_SIZE): Promise<EmployerPage> {
  const all = await listEmployers(db, { q: filter.q });
  const rows = filter.includeArchived ? all : all.filter((e) => e.archivedAt === null);
  return { ...paginate(rows, filter.page ?? 1, pageSize), hidden: all.length - rows.length };
}

export type EmployerOption = { id: number; name: string; archived: boolean };

/**
 * Choices of an employer picker, by name: non-archived employers only, plus
 * `keepId` even when archived (the employer already linked to a vacancy), or
 * every employer with `includeArchived`.
 */
export async function listEmployerOptions(db: Db, keepId?: number, includeArchived = false): Promise<EmployerOption[]> {
  const rows = await db
    .select({ id: employers.id, name: employers.name, archivedAt: employers.archivedAt })
    .from(employers)
    .where(eq(employers.roomId, db.roomId));
  return rows
    .filter((e) => includeArchived || e.archivedAt === null || e.id === keepId)
    .map((e) => ({ id: e.id, name: e.name, archived: e.archivedAt !== null }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru') || a.id - b.id);
}

/**
 * Archives an employer the agency no longer works with. Refused while any of
 * its vacancies has an agreed or working placement; its open vacancies are
 * closed in the same transaction. Nothing is deleted.
 */
export async function archiveEmployer(db: Db, id: number): Promise<Employer> {
  const roomId = db.roomId;
  return db.transaction(async (tx) => {
    const [employer] = await tx
      .select()
      .from(employers)
      .where(and(eq(employers.id, id), eq(employers.roomId, roomId)));
    if (!employer) notFound();
    if (employer.archivedAt !== null) return employer;
    const [active] = await tx
      .select({ id: placements.id })
      .from(placements)
      .innerJoin(vacancies, and(eq(vacancies.id, placements.vacancyId), eq(vacancies.roomId, roomId)))
      .where(
        and(
          eq(placements.roomId, roomId),
          eq(vacancies.employerId, id),
          inArray(placements.status, ACTIVE_PLACEMENT_STATUSES),
        ),
      )
      .limit(1);
    if (active) throw new AppError('employers.errors.hasActivePlacements');
    await tx
      .update(vacancies)
      .set({ status: 'closed' })
      .where(and(eq(vacancies.roomId, roomId), eq(vacancies.employerId, id), inArray(vacancies.status, ACTIVE_VACANCY_STATUSES)));
    const [archived] = await tx
      .update(employers)
      .set({ archivedAt: Date.now() })
      .where(and(eq(employers.id, id), eq(employers.roomId, roomId), isNull(employers.archivedAt)))
      .returning();
    return archived;
  });
}

/** Brings an archived employer back; its vacancies stay closed until reopened one by one. */
export async function unarchiveEmployer(db: Db, id: number): Promise<Employer> {
  const [employer] = await db
    .update(employers)
    .set({ archivedAt: null })
    .where(and(eq(employers.id, id), eq(employers.roomId, db.roomId)))
    .returning();
  return employer ?? notFound();
}

/** Refuses while the employer still has vacancies, open or closed. */
export async function deleteEmployer(db: Db, id: number): Promise<void> {
  const roomId = db.roomId;
  await db.transaction(async (tx) => {
    const [employer] = await tx
      .select({ id: employers.id })
      .from(employers)
      .where(and(eq(employers.id, id), eq(employers.roomId, roomId)));
    if (!employer) notFound();
    const [vacancy] = await tx
      .select({ id: vacancies.id })
      .from(vacancies)
      .where(and(eq(vacancies.employerId, id), eq(vacancies.roomId, roomId)))
      .limit(1);
    if (vacancy) throw new AppError('employers.errors.hasVacancies');
    await tx.delete(employers).where(and(eq(employers.id, id), eq(employers.roomId, roomId)));
  });
}
