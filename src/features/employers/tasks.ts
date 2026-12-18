import { and, desc, eq, isNull, or } from 'drizzle-orm';
import type { Db } from '@/db';
import { isVacancyActive, type EmployerStatus } from '@/db/enums';
import { employerOffers, employers, users, vacancies } from '@/db/schema';

export type SalesTaskEmployer = {
  id: number;
  name: string;
  status: EmployerStatus;
  nextContactOn: string | null;
  contactPhone: string | null;
  salesName: string | null;
  /** date of the latest offer, for "awaiting answer" */
  lastOfferOn: string | null;
};

export type UnassignedVacancy = { id: number; title: string; employerId: number; employerName: string };

export type SalesTasks = {
  /** a planned contact is today or already overdue */
  contactToday: SalesTaskEmployer[];
  /** spoke with the client, no offer yet */
  sendOffer: SalesTaskEmployer[];
  /** offer sent, no answer yet */
  awaiting: SalesTaskEmployer[];
  /** asked to call back later (the date has not come yet) */
  callbackLater: SalesTaskEmployer[];
  /** active vacancies without a responsible recruiter */
  unassignedVacancies: UnassignedVacancy[];
};

/**
 * The sales manager's to-do list for the dashboard. With `userId` only that manager's clients
 * (and clients nobody is responsible for yet); without it the whole team's.
 */
export async function salesTasks(db: Db, opts: { today: string; userId?: number }): Promise<SalesTasks> {
  const roomId = db.roomId;
  const mine = opts.userId ? or(eq(employers.salesUserId, opts.userId), isNull(employers.salesUserId)) : undefined;
  const [rows, offers, vacancyRows] = await Promise.all([
    db
      .select({
        id: employers.id,
        name: employers.name,
        status: employers.status,
        nextContactOn: employers.nextContactOn,
        contactPhone: employers.contactPhone,
        salesName: users.name,
      })
      .from(employers)
      .leftJoin(users, eq(users.id, employers.salesUserId))
      .where(and(eq(employers.roomId, roomId), isNull(employers.archivedAt), mine)),
    db
      .select({ employerId: employerOffers.employerId, sentOn: employerOffers.sentOn })
      .from(employerOffers)
      .where(eq(employerOffers.roomId, roomId))
      .orderBy(desc(employerOffers.sentOn)),
    db
      .select({
        id: vacancies.id,
        title: vacancies.title,
        status: vacancies.status,
        employerId: employers.id,
        employerName: employers.name,
        salesUserId: employers.salesUserId,
        acceptedByUserId: vacancies.acceptedByUserId,
      })
      .from(vacancies)
      .innerJoin(employers, and(eq(employers.id, vacancies.employerId), eq(employers.roomId, roomId)))
      .where(and(eq(vacancies.roomId, roomId), isNull(vacancies.responsibleUserId), isNull(employers.archivedAt)))
      .orderBy(vacancies.id),
  ]);
  const lastOffer = new Map<number, string>();
  for (const o of offers) if (!lastOffer.has(o.employerId)) lastOffer.set(o.employerId, o.sentOn);
  const items: SalesTaskEmployer[] = rows.map((r) => ({ ...r, lastOfferOn: lastOffer.get(r.id) ?? null }));
  const byDate = (a: SalesTaskEmployer, b: SalesTaskEmployer) =>
    (a.nextContactOn ?? '').localeCompare(b.nextContactOn ?? '') || a.name.localeCompare(b.name);
  const byName = (a: SalesTaskEmployer, b: SalesTaskEmployer) => a.name.localeCompare(b.name);
  const due = (e: SalesTaskEmployer) => e.nextContactOn !== null && e.nextContactOn <= opts.today;

  return {
    contactToday: items.filter(due).sort(byDate),
    sendOffer: items.filter((e) => !due(e) && e.status === 'first_contact').sort(byName),
    awaiting: items
      .filter((e) => !due(e) && (e.status === 'offer_sent' || e.status === 'awaiting'))
      .sort((a, b) => (a.lastOfferOn ?? '').localeCompare(b.lastOfferOn ?? '') || byName(a, b)),
    callbackLater: items.filter((e) => !due(e) && e.status === 'callback').sort(byDate),
    unassignedVacancies: vacancyRows
      .filter((v) => isVacancyActive(v.status))
      .filter(
        (v) =>
          !opts.userId ||
          v.salesUserId === opts.userId ||
          v.acceptedByUserId === opts.userId ||
          (v.salesUserId === null && v.acceptedByUserId === null),
      )
      .map(({ id, title, employerId, employerName }) => ({ id, title, employerId, employerName })),
  };
}
