import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '@/db';
import { housingBlocks, housingCosts, housingLeases, housingStays } from '@/db/schema';
import { addMonths, daysBetween } from '@/lib/dates';
import type { Currency } from '@/lib/money';
import { overlap, prorate } from './charges';
import { housingToday as currentDay } from './clock';
import type { BedRow } from './queries';
import { addDays, stayEnd } from './status';

/*
 * The money line of the dashboard for one month (spec §4):
 *   place cost = (rent for the month + costs of the month) / beds of the property;
 * pass every bed of the properties shown (not a status-filtered subset), or the numbers shrink.
 * A lease of one unit (lease_rooms) is lost money only on that unit's free beds.
 *   losses     = free bed-days × place cost / days in month (unavailable days apart).
 * Rent is prorated by the days a lease covers in the month (a renewal mid-month counts once).
 * Amounts stay in their own currency; nothing is converted.
 */

export type MoneyLine = {
  currency: Currency;
  /** rent and costs of the month */
  costMinor: number;
  /** beds of the properties that have this money */
  beds: number;
  /** cost per bed for the month (costMinor / beds) */
  placeMinor: number;
  lossMinor: number;
};

export type HousingEconomics = {
  period: string;
  daysInMonth: number;
  /** bed-days in the month: free, occupied, closed */
  freeDays: number;
  occupiedDays: number;
  unavailableDays: number;
  money: MoneyLine[];
  /** active leases ending within `leaseDays` of the date, soonest first */
  leasesEnding: { leaseId: number; propertyId: number; endDate: string; noticeDate: string | null }[];
};

export async function housingEconomics(
  db: Db,
  beds: Pick<BedRow, 'bedId' | 'unitId' | 'propertyId'>[],
  date: string,
  leaseDays = 90,
): Promise<HousingEconomics> {
  const roomId = db.roomId;
  const period = date.slice(0, 7);
  const monthStart = `${period}-01`;
  const monthEnd = `${addMonths(period, 1)}-01`;
  const daysInMonth = daysBetween(monthStart, monthEnd);
  const month = { from: monthStart, to: monthEnd };
  const bedIds = beds.map((b) => b.bedId);
  const propertyIds = [...new Set(beds.map((b) => b.propertyId))];
  const empty: HousingEconomics = {
    period,
    daysInMonth,
    freeDays: 0,
    occupiedDays: 0,
    unavailableDays: 0,
    money: [],
    leasesEnding: [],
  };
  if (bedIds.length === 0) return empty;

  const [stays, blocks, leases, costs] = await Promise.all([
    db.select().from(housingStays).where(and(eq(housingStays.roomId, roomId), inArray(housingStays.bedId, bedIds))),
    db.select().from(housingBlocks).where(and(eq(housingBlocks.roomId, roomId), inArray(housingBlocks.bedId, bedIds))),
    db
      .select()
      .from(housingLeases)
      .where(and(eq(housingLeases.roomId, roomId), inArray(housingLeases.propertyId, propertyIds))),
    db
      .select()
      .from(housingCosts)
      .where(
        and(eq(housingCosts.roomId, roomId), inArray(housingCosts.propertyId, propertyIds), eq(housingCosts.period, period)),
      ),
  ]);

  // Bed-days per scope: a whole property, or one unit for a lease of that unit (lease_rooms).
  // Stays and blocks of one bed never overlap (integrity rules).
  const today = currentDay();
  const daysOf = (from: string, to: string | null) => {
    const seg = overlap(month, { from, to });
    return seg ? daysBetween(seg.from, seg.to) : 0;
  };
  type Scope = { beds: number; occupied: number; unavailable: number };
  const scopes = new Map<string, Scope>();
  const scope = (key: string) => {
    const s = scopes.get(key) ?? { beds: 0, occupied: 0, unavailable: 0 };
    scopes.set(key, s);
    return s;
  };
  const bedOf = new Map(beds.map((b) => [b.bedId, b]));
  const keysOf = (b: (typeof beds)[number]) => [`p${b.propertyId}`, `u${b.unitId}`];
  for (const b of beds) for (const k of keysOf(b)) scope(k).beds += 1;
  for (const s of stays) {
    const d = daysOf(s.checkInDate, stayEnd(s, today));
    for (const k of keysOf(bedOf.get(s.bedId)!)) scope(k).occupied += d;
  }
  for (const b of blocks) {
    const d = daysOf(b.fromDate, b.toDate);
    for (const k of keysOf(bedOf.get(b.bedId)!)) scope(k).unavailable += d;
  }

  // Money of the month per scope and currency.
  const amounts = new Map<string, { scope: string; propertyId: number; currency: Currency; minor: number }>();
  const add = (key: string, propertyId: number, currency: Currency, minor: number) => {
    const id = `${key}|${currency}`;
    const a = amounts.get(id) ?? { scope: key, propertyId, currency, minor: 0 };
    a.minor += minor;
    amounts.set(id, a);
  };
  for (const l of leases) {
    // Without an end date only an active lease runs on.
    if (l.status !== 'active' && l.endDate === null) continue;
    const key = l.unitId !== null && scopes.has(`u${l.unitId}`) ? `u${l.unitId}` : `p${l.propertyId}`;
    if (!scopes.has(key)) continue;
    const days = daysOf(l.startDate, l.endDate === null ? null : addDays(l.endDate, 1));
    if (days > 0) add(key, l.propertyId, l.currency, prorate(l.monthlyMinor, days, daysInMonth));
  }
  for (const c of costs) if (scopes.has(`p${c.propertyId}`)) add(`p${c.propertyId}`, c.propertyId, c.currency, c.amountMinor);

  const money = new Map<Currency, MoneyLine>();
  const counted = new Map<Currency, Set<number>>();
  for (const a of amounts.values()) {
    const sc = scopes.get(a.scope)!;
    const free = sc.beds * daysInMonth - sc.occupied - sc.unavailable;
    const line = money.get(a.currency) ?? { currency: a.currency, costMinor: 0, beds: 0, placeMinor: 0, lossMinor: 0 };
    line.costMinor += a.minor;
    line.lossMinor += Math.round((a.minor * free) / (sc.beds * daysInMonth));
    // The place cost divides by the beds of every property that has this money.
    const seen = counted.get(a.currency) ?? new Set<number>();
    if (!seen.has(a.propertyId)) {
      seen.add(a.propertyId);
      line.beds += scopes.get(`p${a.propertyId}`)!.beds;
    }
    counted.set(a.currency, seen);
    money.set(a.currency, line);
  }
  for (const line of money.values()) line.placeMinor = Math.round(line.costMinor / line.beds);

  let occupiedDays = 0;
  let unavailableDays = 0;
  let bedCount = 0;
  for (const [key, p] of scopes) {
    if (!key.startsWith('p')) continue;
    occupiedDays += p.occupied;
    unavailableDays += p.unavailable;
    bedCount += p.beds;
  }

  const horizon = addDays(date, leaseDays);
  const leasesEnding = leases
    .filter((l) => l.status === 'active' && l.endDate !== null && l.endDate >= date && l.endDate <= horizon)
    .map((l) => ({
      leaseId: l.id,
      propertyId: l.propertyId,
      endDate: l.endDate!,
      noticeDate: l.noticeDays ? addDays(l.endDate!, -l.noticeDays) : null,
    }))
    .sort((a, b) => a.endDate.localeCompare(b.endDate));

  return {
    ...empty,
    freeDays: bedCount * daysInMonth - occupiedDays - unavailableDays,
    occupiedDays,
    unavailableDays,
    money: [...money.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
    leasesEnding,
  };
}
