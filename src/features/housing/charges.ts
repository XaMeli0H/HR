import { and, asc, eq, gte, inArray, isNull, lt, or } from 'drizzle-orm';
import type { Db } from '@/db';
import type { HousingChargePayer } from '@/db/enums';
import {
  candidates,
  housingBeds,
  housingCosts,
  housingProperties,
  housingStayCharges,
  housingStays,
  housingUnits,
} from '@/db/schema';
import { toCsv, type CsvCell } from '@/features/reports/csv';
import { addMonths, daysBetween } from '@/lib/dates';
import type { Currency } from '@/lib/money';

/*
 * "Due for housing" for one month (spec: charge = rate × days lived / days in month, split by payer).
 * A stay lives [checkIn, actualCheckOut); each charge applies from its date until the next one, so a
 * mid-month rate change gives two lines. Payer `none` is not money due and is left out.
 */

export type ChargeLine = {
  stayId: number;
  candidateId: number;
  candidateName: string;
  propertyId: number;
  propertyName: string;
  unitNumber: string;
  bedNumber: string;
  payer: Exclude<HousingChargePayer, 'none'>;
  /** first and last day charged (inclusive) */
  fromDate: string;
  toDate: string;
  days: number;
  monthlyMinor: number;
  amountMinor: number;
  currency: Currency;
};

export type MoneyTotal = { currency: Currency; amountMinor: number };
export type PayerTotal = MoneyTotal & { payer: ChargeLine['payer'] };
export type PropertyBalance = {
  propertyId: number;
  propertyName: string;
  currency: Currency;
  chargesMinor: number;
  costsMinor: number;
  /** costs minus charges: what the property costs the company net */
  netMinor: number;
};

export type ChargesReport = {
  period: string;
  daysInMonth: number;
  lines: ChargeLine[];
  totals: PayerTotal[];
  properties: PropertyBalance[];
};

type Segment = { from: string; to: string };

/** [from, to) of a stay, a charge and the month met together; null when they do not. */
export function overlap(...ranges: { from: string; to: string | null }[]): Segment | null {
  let from = '';
  let to: string | null = null;
  for (const r of ranges) {
    if (r.from > from) from = r.from;
    if (r.to !== null && (to === null || r.to < to)) to = r.to;
  }
  if (to === null || from >= to) return null;
  return { from, to };
}

/** Rate × days / days in month, rounded to the minor unit. */
export function prorate(monthlyMinor: number, days: number, daysInMonth: number): number {
  return Math.round((monthlyMinor * days) / daysInMonth);
}

function dayBefore(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export async function housingChargesReport(db: Db, period: string): Promise<ChargesReport> {
  const roomId = db.roomId;
  const monthStart = `${period}-01`;
  const monthEnd = `${addMonths(period, 1)}-01`;
  const daysInMonth = daysBetween(monthStart, monthEnd);

  const stays = await db
    .select({
      id: housingStays.id,
      candidateId: housingStays.candidateId,
      firstName: candidates.firstName,
      lastName: candidates.lastName,
      checkInDate: housingStays.checkInDate,
      actualCheckOutDate: housingStays.actualCheckOutDate,
      propertyId: housingProperties.id,
      propertyName: housingProperties.name,
      unitNumber: housingUnits.number,
      bedNumber: housingBeds.number,
    })
    .from(housingStays)
    .innerJoin(candidates, and(eq(candidates.id, housingStays.candidateId), eq(candidates.roomId, roomId)))
    .innerJoin(housingBeds, and(eq(housingBeds.id, housingStays.bedId), eq(housingBeds.roomId, roomId)))
    .innerJoin(housingUnits, and(eq(housingUnits.id, housingBeds.unitId), eq(housingUnits.roomId, roomId)))
    .innerJoin(housingProperties, and(eq(housingProperties.id, housingUnits.propertyId), eq(housingProperties.roomId, roomId)))
    .where(
      and(
        eq(housingStays.roomId, roomId),
        lt(housingStays.checkInDate, monthEnd),
        or(isNull(housingStays.actualCheckOutDate), gte(housingStays.actualCheckOutDate, monthStart)),
      ),
    );

  const charges =
    stays.length === 0
      ? []
      : await db
          .select()
          .from(housingStayCharges)
          .where(
            and(
              eq(housingStayCharges.roomId, roomId),
              inArray(
                housingStayCharges.stayId,
                stays.map((s) => s.id),
              ),
            ),
          )
          .orderBy(asc(housingStayCharges.stayId), asc(housingStayCharges.fromDate));
  const chargesOf = new Map<number, typeof charges>();
  for (const c of charges) chargesOf.set(c.stayId, [...(chargesOf.get(c.stayId) ?? []), c]);

  const lines: ChargeLine[] = [];
  for (const s of stays) {
    const list = chargesOf.get(s.id) ?? [];
    list.forEach((c, i) => {
      if (c.payer === 'none') return;
      const seg = overlap(
        { from: monthStart, to: monthEnd },
        { from: s.checkInDate, to: s.actualCheckOutDate },
        { from: c.fromDate, to: list[i + 1]?.fromDate ?? null },
      );
      if (!seg) return;
      const days = daysBetween(seg.from, seg.to);
      lines.push({
        stayId: s.id,
        candidateId: s.candidateId,
        candidateName: [s.firstName, s.lastName].filter(Boolean).join(' '),
        propertyId: s.propertyId,
        propertyName: s.propertyName,
        unitNumber: s.unitNumber,
        bedNumber: s.bedNumber,
        payer: c.payer,
        fromDate: seg.from,
        toDate: dayBefore(seg.to),
        days,
        monthlyMinor: c.monthlyMinor,
        amountMinor: prorate(c.monthlyMinor, days, daysInMonth),
        currency: c.currency,
      });
    });
  }
  lines.sort(
    (a, b) =>
      a.propertyName.localeCompare(b.propertyName) ||
      a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true }) ||
      a.bedNumber.localeCompare(b.bedNumber, undefined, { numeric: true }) ||
      a.fromDate.localeCompare(b.fromDate),
  );

  const totals = new Map<string, PayerTotal>();
  for (const l of lines) {
    const key = `${l.payer}|${l.currency}`;
    const t = totals.get(key) ?? { payer: l.payer, currency: l.currency, amountMinor: 0 };
    t.amountMinor += l.amountMinor;
    totals.set(key, t);
  }

  const costs = await db
    .select({
      propertyId: housingCosts.propertyId,
      propertyName: housingProperties.name,
      amountMinor: housingCosts.amountMinor,
      currency: housingCosts.currency,
    })
    .from(housingCosts)
    .innerJoin(housingProperties, and(eq(housingProperties.id, housingCosts.propertyId), eq(housingProperties.roomId, roomId)))
    .where(and(eq(housingCosts.roomId, roomId), eq(housingCosts.period, period)));

  const balances = new Map<string, PropertyBalance>();
  const balance = (propertyId: number, propertyName: string, currency: Currency) => {
    const key = `${propertyId}|${currency}`;
    let b = balances.get(key);
    if (!b) {
      b = { propertyId, propertyName, currency, chargesMinor: 0, costsMinor: 0, netMinor: 0 };
      balances.set(key, b);
    }
    return b;
  };
  for (const l of lines) balance(l.propertyId, l.propertyName, l.currency).chargesMinor += l.amountMinor;
  for (const c of costs) balance(c.propertyId, c.propertyName, c.currency).costsMinor += c.amountMinor;
  const properties = [...balances.values()]
    .map((b) => ({ ...b, netMinor: b.costsMinor - b.chargesMinor }))
    .sort((a, b) => a.propertyName.localeCompare(b.propertyName) || a.currency.localeCompare(b.currency));

  return {
    period,
    daysInMonth,
    lines,
    totals: [...totals.values()].sort((a, b) => a.payer.localeCompare(b.payer) || a.currency.localeCompare(b.currency)),
    properties,
  };
}

/** The report as CSV: one line per charged piece, then totals by payer. */
export function chargesCsv(report: ChargesReport, t: (key: string) => string): string {
  const headers = [
    t('charges.candidate'),
    t('charges.place'),
    t('charges.payer'),
    t('charges.from'),
    t('charges.to'),
    t('charges.days'),
    t('charges.rate'),
    t('charges.amount'),
    t('charges.currency'),
  ];
  const rows: CsvCell[][] = report.lines.map((l) => [
    l.candidateName,
    `${l.propertyName} · ${l.unitNumber} · ${l.bedNumber}`,
    t(`payer.${l.payer}`),
    l.fromDate,
    l.toDate,
    l.days,
    { money: l.monthlyMinor },
    { money: l.amountMinor },
    l.currency,
  ]);
  for (const total of report.totals) {
    rows.push([t('charges.total'), '', t(`payer.${total.payer}`), '', '', '', '', { money: total.amountMinor }, total.currency]);
  }
  return toCsv(headers, rows);
}
