import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { ACTIVE_VACANCY_STATUSES, type EmployerInterest, type EmployerStatus, isVacancyActive } from '@/db/enums';
import type { Db } from '@/db';
import { employerOffers, employers, placements, users, vacancies } from '@/db/schema';
import { employerCallDue, employerWaiting, employerWaitingLong } from '@/features/dashboard/rules';
import { dayOf, today as todayDate } from '@/lib/dates';
import { ACTIVE_PLACEMENT_STATUSES } from '@/features/placements/service';
import { AppError } from '@/lib/action';
import { PAGE_SIZE, paginate, type Paginated } from '@/lib/paginate';

export type Employer = typeof employers.$inferSelect;
/** An employer plus its vacancies (all, open, closed) and the name of its sales manager. */
export type EmployerListItem = Employer & {
  vacancyCount: number;
  openVacancyCount: number;
  closedVacancyCount: number;
  salesName: string | null;
};

const OPTIONAL_FIELDS = [
  'idno',
  'address',
  'contactName',
  'contactPosition',
  'contactPhone',
  'contactEmail',
  'source',
  'notes',
] as const;

export type EmployerInput = { name: string } & { [K in (typeof OPTIONAL_FIELDS)[number]]?: string | null } & {
  salesUserId?: number | null;
  /** `YYYY-MM-DD` */
  firstContactOn?: string | null;
  interest?: EmployerInterest | null;
};

/** Trims the text fields; empty optional fields become null. */
function toRow(input: EmployerInput) {
  const row = { name: input.name.trim() } as Pick<Employer, 'name' | (typeof OPTIONAL_FIELDS)[number]>;
  for (const field of OPTIONAL_FIELDS) row[field] = input[field]?.trim() || null;
  return {
    ...row,
    salesUserId: input.salesUserId ?? null,
    firstContactOn: input.firstContactOn || null,
    interest: input.interest ?? null,
  };
}

async function checkSalesUser(db: Db, userId: number | null | undefined) {
  if (userId == null) return;
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), or(eq(users.roomId, db.roomId), isNull(users.roomId))));
  if (!user) throw new AppError('vacancies.errors.userNotFound', 'salesUserId');
}

function notFound(): never {
  throw new AppError('employers.errors.notFound');
}

export async function createEmployer(db: Db, input: EmployerInput): Promise<Employer> {
  await checkSalesUser(db, input.salesUserId);
  const [employer] = await db
    .insert(employers)
    .values({ ...toRow(input), roomId: db.roomId, createdAt: Date.now() })
    .returning();
  return employer;
}

export async function updateEmployer(db: Db, id: number, input: EmployerInput): Promise<Employer> {
  await checkSalesUser(db, input.salesUserId);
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
  const text = [employer.name, employer.idno, employer.contactName, employer.contactPhone, employer.source]
    .filter(Boolean)
    .join('\n');
  return text.toLocaleLowerCase().includes(q);
}

export type EmployerListFilter = {
  q?: string;
  status?: EmployerStatus;
  salesUserId?: number;
  /** employers interested in this direction (or both) */
  direction?: 'local' | 'foreign';
  /** dashboard lists: contact due, waiting for an answer, waiting too long */
  show?: 'call' | 'waiting' | 'late';
  /** «today» for `show` (defaults to the clock) */
  today?: string;
};

/**
 * Newest first. `q` matches name, IDNO, contact person, phone and source, case-insensitively
 * for any alphabet. SQLite's LOWER/LIKE fold only ASCII, so the text search runs in JS.
 */
export async function listEmployers(db: Db, filter: EmployerListFilter = {}): Promise<EmployerListItem[]> {
  const [rows, vacancyRows, offerRows] = await Promise.all([
    db
      .select({ employer: employers, salesName: users.name })
      .from(employers)
      .leftJoin(users, eq(users.id, employers.salesUserId))
      .where(eq(employers.roomId, db.roomId))
      .orderBy(desc(employers.createdAt), desc(employers.id)),
    db
      .select({ employerId: vacancies.employerId, status: vacancies.status, direction: vacancies.direction })
      .from(vacancies)
      .where(eq(vacancies.roomId, db.roomId)),
    filter.show === 'late'
      ? db
          .select({ employerId: employerOffers.employerId, sentOn: employerOffers.sentOn })
          .from(employerOffers)
          .where(eq(employerOffers.roomId, db.roomId))
      : Promise.resolve([]),
  ]);
  const lastOffer = new Map<number, string>();
  for (const o of offerRows) if ((lastOffer.get(o.employerId) ?? '') < o.sentOn) lastOffer.set(o.employerId, o.sentOn);
  const day = filter.today ?? todayDate();
  const shown = (e: Employer) =>
    !filter.show ||
    (filter.show === 'call' && employerCallDue(e, day)) ||
    (filter.show === 'waiting' && employerWaiting(e)) ||
    (filter.show === 'late' &&
      employerWaitingLong(e, lastOffer.get(e.id) ?? (e.statusChangedAt ? dayOf(e.statusChangedAt) : dayOf(e.createdAt)), day));
  const counts = new Map<number, { open: number; closed: number; directions: Set<string> }>();
  for (const v of vacancyRows) {
    const c = counts.get(v.employerId) ?? { open: 0, closed: 0, directions: new Set<string>() };
    if (isVacancyActive(v.status)) c.open += 1;
    else c.closed += 1;
    if (v.direction) c.directions.add(v.direction);
    counts.set(v.employerId, c);
  }

  const q = filter.q?.trim().toLocaleLowerCase();
  return rows
    .filter((row) => !q || matches(row.employer, q))
    .filter((row) => !filter.status || row.employer.status === filter.status)
    .filter((row) => shown(row.employer))
    .filter((row) => !filter.salesUserId || row.employer.salesUserId === filter.salesUserId)
    .filter(
      (row) =>
        !filter.direction ||
        row.employer.interest === filter.direction ||
        row.employer.interest === 'both' ||
        counts.get(row.employer.id)?.directions.has(filter.direction),
    )
    .map((row) => {
      const c = counts.get(row.employer.id);
      return {
        ...row.employer,
        salesName: row.salesName,
        vacancyCount: (c?.open ?? 0) + (c?.closed ?? 0),
        openVacancyCount: c?.open ?? 0,
        closedVacancyCount: c?.closed ?? 0,
      };
    });
}

export type EmployerPageFilter = EmployerListFilter & { includeArchived?: boolean; page?: number };
export type EmployerPage = Paginated<EmployerListItem> & {
  /** Archived employers matching the search but hidden because the switch is off. */
  hidden: number;
};

/** The employers list page: archived employers only when `includeArchived`, plus how many are hidden. */
export async function listEmployersPage(db: Db, filter: EmployerPageFilter, pageSize = PAGE_SIZE): Promise<EmployerPage> {
  const { q, status, salesUserId, direction, show } = filter;
  const all = await listEmployers(db, { q, status, salesUserId, direction, show });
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
