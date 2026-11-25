import { desc, eq, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { employers, vacancies } from '@/db/schema';
import { AppError } from '@/lib/action';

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
    .values({ ...toRow(input), createdAt: Date.now() })
    .returning();
  return employer;
}

export async function updateEmployer(db: Db, id: number, input: EmployerInput): Promise<Employer> {
  const [employer] = await db.update(employers).set(toRow(input)).where(eq(employers.id, id)).returning();
  return employer ?? notFound();
}

export async function getEmployer(db: Db, id: number): Promise<Employer | null> {
  const [employer] = await db.select().from(employers).where(eq(employers.id, id));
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
    .select({
      employer: employers,
      vacancyCount: sql<number>`(select count(*) from ${vacancies} where ${vacancies.employerId} = ${employers.id})`,
    })
    .from(employers)
    .orderBy(desc(employers.createdAt), desc(employers.id));

  const q = filter.q?.trim().toLocaleLowerCase();
  return rows
    .filter((row) => !q || matches(row.employer, q))
    .map((row) => ({ ...row.employer, vacancyCount: Number(row.vacancyCount) }));
}

/** Refuses while the employer still has vacancies, open or closed. */
export async function deleteEmployer(db: Db, id: number): Promise<void> {
  await db.transaction(async (tx) => {
    const [employer] = await tx.select({ id: employers.id }).from(employers).where(eq(employers.id, id));
    if (!employer) notFound();
    const [vacancy] = await tx.select({ id: vacancies.id }).from(vacancies).where(eq(vacancies.employerId, id)).limit(1);
    if (vacancy) throw new AppError('employers.errors.hasVacancies');
    await tx.delete(employers).where(eq(employers.id, id));
  });
}
