import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '@/db';
import { employerInteractions, employerOffers, employers, users, vacancies } from '@/db/schema';
import { addCounts, emptyCounts, sumByDirection, vacancyCounts, type DirectionCounts, type DirectionSummary } from '@/features/employers/crm';
import { dayOf } from '@/lib/dates';

/*
 * «Продажи» and «Рекрутинг» reports for the head of the agency. A period filters by the day
 * of each event (app time zone); no period = all time.
 */

type Period = { from?: string; to?: string };

function within({ from, to }: Period, day: string | null): boolean {
  if (!from && !to) return true;
  return day !== null && (!from || day >= from) && (!to || day <= to);
}

export type SalesCounts = {
  /** employers added */
  newEmployers: number;
  calls: number;
  offers: number;
  /** employers that became «interested» */
  interested: number;
  /** employers that became active clients */
  deals: number;
  /** vacancies taken from clients */
  vacancies: number;
  /** employers with the first contact in the period… */
  firstContacts: number;
  /** …of them active clients now */
  converted: number;
};

export type SalesRow = SalesCounts & { userId: number | null; name: string | null };
export type SalesReport = { rows: SalesRow[]; totals: SalesCounts };

const emptySales = (): SalesCounts => ({
  newEmployers: 0,
  calls: 0,
  offers: 0,
  interested: 0,
  deals: 0,
  vacancies: 0,
  firstContacts: 0,
  converted: 0,
});

/** Share of first contacts that became clients, whole percent; null without first contacts. */
export function conversion(c: SalesCounts): number | null {
  return c.firstContacts ? Math.round((c.converted / c.firstContacts) * 100) : null;
}

export async function salesReport(db: Db, period: Period = {}): Promise<SalesReport> {
  const roomId = db.roomId;
  const [people, employerRows, entries, offerRows, vacancyRows] = await Promise.all([
    db.select({ id: users.id, name: users.name }).from(users),
    db
      .select({
        id: employers.id,
        createdAt: employers.createdAt,
        salesUserId: employers.salesUserId,
        firstContactOn: employers.firstContactOn,
        status: employers.status,
      })
      .from(employers)
      .where(eq(employers.roomId, roomId)),
    db
      .select({
        employerId: employerInteractions.employerId,
        at: employerInteractions.at,
        type: employerInteractions.type,
        result: employerInteractions.result,
        userId: employerInteractions.userId,
      })
      .from(employerInteractions)
      .where(and(eq(employerInteractions.roomId, roomId), inArray(employerInteractions.type, ['call', 'status']))),
    db
      .select({ sentOn: employerOffers.sentOn, userId: employerOffers.userId })
      .from(employerOffers)
      .where(eq(employerOffers.roomId, roomId)),
    db
      .select({ openedAt: vacancies.openedAt, acceptedByUserId: vacancies.acceptedByUserId })
      .from(vacancies)
      .where(eq(vacancies.roomId, roomId)),
  ]);
  const names = new Map(people.map((u) => [u.id, u.name]));
  const rows = new Map<number | null, SalesCounts>();
  const row = (userId: number | null) => {
    let r = rows.get(userId);
    if (!r) rows.set(userId, (r = emptySales()));
    return r;
  };

  for (const e of employerRows) {
    if (within(period, dayOf(e.createdAt))) row(e.salesUserId).newEmployers += 1;
    if (e.firstContactOn && within(period, e.firstContactOn)) {
      const r = row(e.salesUserId);
      r.firstContacts += 1;
      if (e.status === 'client') r.converted += 1;
    }
  }
  const interested = new Set<string>();
  const deals = new Set<string>();
  for (const x of entries) {
    if (!within(period, dayOf(x.at))) continue;
    if (x.type === 'call') row(x.userId).calls += 1;
    else if (x.result === 'interested') interested.add(`${x.userId}:${x.employerId}`);
    else if (x.result === 'client') deals.add(`${x.userId}:${x.employerId}`);
  }
  const userOf = (key: string) => (key.startsWith('null:') ? null : Number(key.split(':')[0]));
  for (const key of interested) row(userOf(key)).interested += 1;
  for (const key of deals) row(userOf(key)).deals += 1;
  for (const o of offerRows) if (within(period, o.sentOn)) row(o.userId).offers += 1;
  for (const v of vacancyRows) if (within(period, v.openedAt)) row(v.acceptedByUserId).vacancies += 1;

  const totals = emptySales();
  const list: SalesRow[] = [...rows.entries()]
    .map(([userId, counts]) => {
      for (const key of Object.keys(totals) as (keyof SalesCounts)[]) totals[key] += counts[key];
      return { userId, name: userId === null ? null : (names.get(userId) ?? null), ...counts };
    })
    .sort((a, b) => (a.name === null ? 1 : b.name === null ? -1 : a.name.localeCompare(b.name)));
  return { rows: list, totals };
}

export type RecruitingRow = DirectionCounts & { userId: number | null; name: string | null; vacancies: number };
export type RecruitingReport = {
  rows: RecruitingRow[];
  totals: DirectionCounts & { vacancies: number };
  byDirection: DirectionSummary;
};

/**
 * Results per responsible recruiter and per direction, over the vacancies opened in the period.
 * A vacancy of several recruiters counts for each of them, but once in the totals.
 */
export async function recruitingReport(db: Db, period: Period = {}): Promise<RecruitingReport> {
  const [people, counts] = await Promise.all([
    db.select({ id: users.id, name: users.name }).from(users),
    vacancyCounts(db, period),
  ]);
  const names = new Map(people.map((u) => [u.id, u.name]));
  const totals = emptyCounts();
  const byUser = new Map<number | null, DirectionCounts>();
  for (const v of counts) {
    addCounts(totals, v.counts);
    for (const userId of v.recruiterIds.length ? v.recruiterIds : [null]) {
      let c = byUser.get(userId);
      if (!c) byUser.set(userId, (c = emptyCounts()));
      addCounts(c, v.counts);
    }
  }
  const rows: RecruitingRow[] = [...byUser.entries()]
    .map(([userId, c]) => ({
      userId,
      name: userId === null ? null : (names.get(userId) ?? null),
      vacancies: c.openVacancies + c.closedVacancies,
      ...c,
    }))
    .sort((a, b) => (a.name === null ? 1 : b.name === null ? -1 : a.name.localeCompare(b.name)));
  return {
    rows,
    totals: { ...totals, vacancies: totals.openVacancies + totals.closedVacancies },
    byDirection: sumByDirection(counts),
  };
}
