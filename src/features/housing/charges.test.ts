import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { housingBeds } from '@/db/schema';
import { createCandidate } from '@/features/candidates/service';
import { createUser } from '@/features/settings/service';
import { createTestDb } from '@/test/db';
import { housingChargesReport, overlap, prorate } from './charges';
import { addCost } from './leases';
import { checkIn, checkOut, createLocation, createProperty, createUnit, setCharge } from './service';
import { withToday } from './clock';

let db: Db;
let userId: number;
let propertyId: number;
let beds: number[];
let ravi: number;
let anna: number;

beforeEach(async () => {
  db = await createTestDb();
  userId = (await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' })).id;
  ravi = (await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, userId)).id;
  anna = (await createCandidate(db, { firstName: 'Anna', lastName: 'Petrova', country: 'UA' }, userId)).id;
  const location = await createLocation(db, { name: 'Кишинёв' }, userId);
  propertyId = (await createProperty(db, { locationId: location.id, name: 'Дом', ownership: 'lease_whole' }, userId)).id;
  const unitId = (await createUnit(db, { propertyId, number: '1', kind: 'mixed', bedCount: 2 }, userId)).id;
  beds = (
    await db
      .select({ id: housingBeds.id })
      .from(housingBeds)
      .where(and(eq(housingBeds.roomId, db.roomId), eq(housingBeds.unitId, unitId)))
  ).map((r) => r.id);
});

describe('charge arithmetic', () => {
  it('meets ranges half-open', () => {
    expect(overlap({ from: '2046-04-01', to: '2046-05-01' }, { from: '2046-03-20', to: null })).toEqual({
      from: '2046-04-01',
      to: '2046-05-01',
    });
    expect(overlap({ from: '2046-04-01', to: '2046-05-01' }, { from: '2046-03-20', to: '2046-04-01' })).toBeNull();
  });
  it('prorates by days in month', () => {
    expect(prorate(300_00, 30, 30)).toBe(300_00);
    expect(prorate(310_00, 10, 31)).toBe(100_00);
    expect(prorate(100_00, 1, 3)).toBe(33_33);
  });
});

describe('housingChargesReport', () => {
  it('splits a mid-month rate change, cuts at check-out and sums by payer', async () => {
    await withToday('2046-04-01', async () => {
      const r = await checkIn(
        db,
        { bedId: beds[0], candidateId: ravi, checkInDate: '2046-03-20', plannedCheckOutDate: null, charge: { payer: 'worker', monthlyMinor: 3000_00, currency: 'MDL' } },
        userId,
      );
      await setCharge(db, r.stay.id, '2046-04-16', { payer: 'employer', monthlyMinor: 4500_00, currency: 'MDL' }, userId);
      const a = await checkIn(
        db,
        { bedId: beds[1], candidateId: anna, checkInDate: '2046-04-01', plannedCheckOutDate: null, charge: { payer: 'worker', monthlyMinor: 3000_00, currency: 'MDL' } },
        userId,
      );
      await checkOut(db, a.stay.id, '2046-04-11', userId);
    });
    await addCost(db, { propertyId, period: '2046-04', category: 'utilities', amountMinor: 10000_00, currency: 'MDL' }, userId);

    const report = await housingChargesReport(db, '2046-04');
    expect(report.daysInMonth).toBe(30);
    expect(report.lines.map((l) => [l.candidateName, l.payer, l.fromDate, l.toDate, l.days, l.amountMinor])).toEqual([
      ['Ravi Kumar', 'worker', '2046-04-01', '2046-04-15', 15, 1500_00],
      ['Ravi Kumar', 'employer', '2046-04-16', '2046-04-30', 15, 2250_00],
      ['Anna Petrova', 'worker', '2046-04-01', '2046-04-10', 10, 1000_00],
    ]);
    expect(report.totals).toEqual([
      { payer: 'employer', currency: 'MDL', amountMinor: 2250_00 },
      { payer: 'worker', currency: 'MDL', amountMinor: 2500_00 },
    ]);
    expect(report.properties).toEqual([
      expect.objectContaining({ propertyId, chargesMinor: 4750_00, costsMinor: 10000_00, netMinor: 5250_00 }),
    ]);

    // March: only Ravi, 12 days of 31 at the worker rate.
    const march = await housingChargesReport(db, '2046-03');
    expect(march.lines.map((l) => [l.days, l.amountMinor])).toEqual([[12, prorate(3000_00, 12, 31)]]);
  });

  it('leaves out payer none', async () => {
    await withToday('2046-04-01', () =>
      checkIn(
        db,
        { bedId: beds[0], candidateId: ravi, checkInDate: '2046-04-01', plannedCheckOutDate: null, charge: { payer: 'none', monthlyMinor: 0, currency: 'MDL' } },
        userId,
      ),
    );
    const report = await housingChargesReport(db, '2046-04');
    expect(report.lines).toEqual([]);
    expect(report.totals).toEqual([]);
  });
});

describe('chargesCsv', () => {
  it('writes lines and payer totals with money cells', async () => {
    const { chargesCsv } = await import('./charges');
    const csv = chargesCsv(
      {
        period: '2046-04',
        daysInMonth: 30,
        lines: [
          {
            stayId: 1, candidateId: 1, candidateName: '=Evil', propertyId: 1, propertyName: 'Дом', unitNumber: '1', bedNumber: '2',
            payer: 'worker', fromDate: '2046-04-01', toDate: '2046-04-15', days: 15, monthlyMinor: 3000_00, amountMinor: 1500_00, currency: 'MDL',
          },
        ],
        totals: [{ payer: 'worker', currency: 'MDL', amountMinor: 1500_00 }],
        properties: [],
      },
      (key) => key,
    );
    const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe(`'=Evil;Дом · 1 · 2;payer.worker;2046-04-01;2046-04-15;15;"3000,00";"1500,00";MDL`);
    expect(lines[2]).toBe('charges.total;;payer.worker;;;;;"1500,00";MDL');
  });
});
