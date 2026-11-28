import { and, desc, eq, type SQL } from 'drizzle-orm';
import type { Db } from '@/db';
import type { VacancyStatus } from '@/db/enums';
import { employers, placements, vacancies } from '@/db/schema';
import { AppError } from '@/lib/action';
import { isAmountInRange, type Currency } from '@/lib/money';
import { PAGE_SIZE, paginate, type Paginated } from '@/lib/paginate';

export type Vacancy = typeof vacancies.$inferSelect;
/** A vacancy plus the name of its employer and whether that employer is archived. */
export type VacancyListItem = Vacancy & { employerName: string; employerArchived: boolean };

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
};

function toRow(input: VacancyInput) {
  return {
    employerId: input.employerId,
    title: input.title.trim(),
    location: input.location?.trim() || null,
    headcount: input.headcount ?? 1,
    salaryMinor: input.salaryMinor ?? null,
    salaryCurrency: input.salaryCurrency ?? 'MDL',
    defaultCommissionBps: input.defaultCommissionBps ?? null,
    status: input.status ?? 'open',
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

function checkSalary(input: VacancyInput): void {
  if (input.salaryMinor != null && !isAmountInRange(input.salaryMinor)) {
    throw new AppError('common.errors.amountTooLarge', 'salary');
  }
}

export async function createVacancy(db: Db, input: VacancyInput): Promise<Vacancy> {
  checkSalary(input);
  if (await requireEmployer(db, input.employerId)) employerArchived();
  const [vacancy] = await db
    .insert(vacancies)
    .values({ ...toRow(input), roomId: db.roomId })
    .returning();
  return vacancy;
}

export async function updateVacancy(db: Db, id: number, input: VacancyInput): Promise<Vacancy> {
  checkSalary(input);
  const archived = await requireEmployer(db, input.employerId);
  const [current] = await db
    .select({ employerId: vacancies.employerId })
    .from(vacancies)
    .where(and(eq(vacancies.id, id), eq(vacancies.roomId, db.roomId)));
  // An archived employer's old vacancy stays editable, but cannot be reopened or gain an archived employer.
  if (archived && (toRow(input).status === 'open' || (current && current.employerId !== input.employerId))) {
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
  const [vacancy] = await db
    .update(vacancies)
    .set(toRow(input))
    .where(and(eq(vacancies.id, id), eq(vacancies.roomId, db.roomId)))
    .returning();
  return vacancy ?? notFound();
}

export async function getVacancy(db: Db, id: number): Promise<Vacancy | null> {
  const [vacancy] = await db
    .select()
    .from(vacancies)
    .where(and(eq(vacancies.id, id), eq(vacancies.roomId, db.roomId)));
  return vacancy ?? null;
}

export type VacancyFilter = { employerId?: number; status?: VacancyStatus; q?: string };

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

  const rows = await db
    .select({ vacancy: vacancies, employerName: employers.name, employerArchivedAt: employers.archivedAt })
    .from(vacancies)
    .innerJoin(employers, and(eq(employers.id, vacancies.employerId), eq(employers.roomId, db.roomId)))
    .where(and(...conditions))
    .orderBy(desc(vacancies.id));

  const q = filter.q?.trim().toLocaleLowerCase();
  return rows
    .map((row) => ({ ...row.vacancy, employerName: row.employerName, employerArchived: row.employerArchivedAt !== null }))
    .filter((item) => !q || matches(item, q));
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

/** Vacancies offered in the placement form: open ones of non-archived employers. */
export async function listVacancyOptions(db: Db): Promise<VacancyListItem[]> {
  return (await listVacancies(db, { status: 'open' })).filter((v) => !v.employerArchived);
}

/** Refuses while any placement points at the vacancy: close it instead. */
export async function deleteVacancy(db: Db, id: number): Promise<void> {
  const roomId = db.roomId;
  await db.transaction(async (tx) => {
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
    await tx.delete(vacancies).where(and(eq(vacancies.id, id), eq(vacancies.roomId, roomId)));
  });
}
