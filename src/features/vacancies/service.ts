import { and, desc, eq, type SQL } from 'drizzle-orm';
import type { Db } from '@/db';
import type { VacancyStatus } from '@/db/enums';
import { employers, placements, vacancies } from '@/db/schema';
import { AppError } from '@/lib/action';
import { isAmountInRange, type Currency } from '@/lib/money';

export type Vacancy = typeof vacancies.$inferSelect;
/** A vacancy plus the name of its employer. */
export type VacancyListItem = Vacancy & { employerName: string };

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

async function requireEmployer(db: Db, employerId: number): Promise<void> {
  const [employer] = await db.select({ id: employers.id }).from(employers).where(eq(employers.id, employerId));
  if (!employer) throw new AppError('vacancies.errors.employerNotFound', 'employerId');
}

function checkSalary(input: VacancyInput): void {
  if (input.salaryMinor != null && !isAmountInRange(input.salaryMinor)) {
    throw new AppError('common.errors.amountTooLarge', 'salary');
  }
}

export async function createVacancy(db: Db, input: VacancyInput): Promise<Vacancy> {
  checkSalary(input);
  await requireEmployer(db, input.employerId);
  const [vacancy] = await db.insert(vacancies).values(toRow(input)).returning();
  return vacancy;
}

export async function updateVacancy(db: Db, id: number, input: VacancyInput): Promise<Vacancy> {
  checkSalary(input);
  await requireEmployer(db, input.employerId);
  const [current] = await db.select({ employerId: vacancies.employerId }).from(vacancies).where(eq(vacancies.id, id));
  if (current && current.employerId !== input.employerId) {
    const [placement] = await db.select({ id: placements.id }).from(placements).where(eq(placements.vacancyId, id)).limit(1);
    if (placement) throw new AppError('vacancies.errors.employerLocked', 'employerId');
  }
  const [vacancy] = await db.update(vacancies).set(toRow(input)).where(eq(vacancies.id, id)).returning();
  return vacancy ?? notFound();
}

export async function getVacancy(db: Db, id: number): Promise<Vacancy | null> {
  const [vacancy] = await db.select().from(vacancies).where(eq(vacancies.id, id));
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
  const conditions: SQL[] = [];
  if (filter.employerId) conditions.push(eq(vacancies.employerId, filter.employerId));
  if (filter.status) conditions.push(eq(vacancies.status, filter.status));

  const rows = await db
    .select({ vacancy: vacancies, employerName: employers.name })
    .from(vacancies)
    .innerJoin(employers, eq(employers.id, vacancies.employerId))
    .where(and(...conditions))
    .orderBy(desc(vacancies.id));

  const q = filter.q?.trim().toLocaleLowerCase();
  return rows
    .map((row) => ({ ...row.vacancy, employerName: row.employerName }))
    .filter((item) => !q || matches(item, q));
}

/** Refuses while any placement points at the vacancy: close it instead. */
export async function deleteVacancy(db: Db, id: number): Promise<void> {
  await db.transaction(async (tx) => {
    const [vacancy] = await tx.select({ id: vacancies.id }).from(vacancies).where(eq(vacancies.id, id));
    if (!vacancy) notFound();
    const [placement] = await tx.select({ id: placements.id }).from(placements).where(eq(placements.vacancyId, id)).limit(1);
    if (placement) throw new AppError('vacancies.errors.hasPlacements');
    await tx.delete(vacancies).where(eq(vacancies.id, id));
  });
}
