import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { asc, count, eq, isNotNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { bulkCount, seed } from '@/db/seed';
import {
  candidates,
  commissionAccruals,
  currencyRates,
  deadlines,
  documents,
  employers,
  expenses,
  placements,
  reimbursements,
  stageHistory,
  users,
  vacancies,
} from '@/db/schema';
import { listCandidates } from '@/features/candidates/service';
import { daysOnStage } from '@/features/candidates/tracker';
import { attentionList } from '@/features/dashboard/service';
import { listReminders } from '@/features/deadlines/reminders';
import { createEmployer, listEmployers } from '@/features/employers/service';
import { paybackReport } from '@/features/reports/service';
import { createUser } from '@/features/settings/service';
import { listVacancies } from '@/features/vacancies/service';
import { addMonths, dayOf, daysBetween, formatDateTime, monthOf, today } from '@/lib/dates';
import { STAGES } from '@/lib/stages';
import { createTestDb } from '@/test/db';

const TABLES = [users, candidates, employers, vacancies, placements, expenses, reimbursements, documents, deadlines, commissionAccruals, currencyRates];

async function counts(db: Db): Promise<number[]> {
  const result: number[] = [];
  for (const table of TABLES) result.push((await db.select({ n: count() }).from(table))[0].n);
  return result;
}

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'hr-seed-'));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('seed', () => {
  it('fills a pristine database with consistent demo data, and a second run changes nothing', async () => {
    const db = await createTestDb();
    expect(await seed(db, dir)).toEqual({ seeded: true, createdUser: true });

    const people = await listCandidates(db);
    expect(people).toHaveLength(10);
    expect(people.filter((p) => p.status === 'rejected')).toHaveLength(1);
    const stages = new Set(people.filter((p) => p.status === 'active').map((p) => p.stage));
    for (const stage of STAGES) expect(stages.has(stage)).toBe(true);
    expect(await listEmployers(db)).toHaveLength(2);
    expect(await listVacancies(db)).toHaveLength(3);

    const reminders = await listReminders(db, { today: today(), horizonDays: 30 });
    expect(reminders.some((r) => r.overdue)).toBe(true);
    expect((await paybackReport(db)).rows.length).toBeGreaterThan(0);

    // Documents: one expired, one expiring within 30 days, one far in the future.
    const left = (await db.select().from(documents)).map((d) => daysBetween(today(), d.expiresAt!));
    expect(left.some((d) => d < 0)).toBe(true);
    expect(left.some((d) => d >= 0 && d <= 30)).toBe(true);
    expect(left.some((d) => d > 365)).toBe(true);

    expect(new Set((await db.select().from(expenses)).map((e) => e.currency))).toEqual(new Set(['MDL', 'EUR', 'USD']));
    const accruals = await db.select().from(commissionAccruals);
    expect(accruals.some((a) => a.status === 'received')).toBe(true);
    expect(accruals.some((a) => a.period === monthOf(today()))).toBe(true);
    expect(accruals.every((a) => a.period <= addMonths(monthOf(today()), 0))).toBe(true);
    expect(await db.select().from(deadlines).where(isNotNull(deadlines.doneAt))).toHaveLength(1);
    expect((await db.select().from(placements)).every((p) => !p.startDate || !p.agreedAt || p.agreedAt <= p.startDate)).toBe(true);
    // Only working or ended placements accrue; nobody who left still holds a working placement.
    const allPlacements = await db.select().from(placements);
    const statusOf = new Map(allPlacements.map((p) => [p.id, p.status]));
    expect(accruals.every((a) => ['working', 'ended'].includes(statusOf.get(a.placementId)!))).toBe(true);
    const working = new Set(allPlacements.filter((p) => p.status === 'working').map((p) => p.candidateId));
    expect(people.filter((p) => p.status !== 'active').every((p) => !working.has(p.id))).toBe(true);

    const before = await counts(db);
    expect(await seed(db, dir)).toEqual({ seeded: false, createdUser: false });
    expect(await counts(db)).toEqual(before);
  });

  it('refuses a database that already has a user, changing nothing', async () => {
    const db = await createTestDb();
    await createUser(db, { login: 'real', name: 'Настоящий', password: 'password123' });
    const before = await counts(db);
    expect(await seed(db, dir)).toEqual({ seeded: false, createdUser: false });
    expect(await counts(db)).toEqual(before);
  });

  it('refuses a database that already has an employer, changing nothing', async () => {
    const db = await createTestDb();
    await createEmployer(db, { name: 'Мой работодатель' });
    const before = await counts(db);
    expect(await seed(db, dir)).toEqual({ seeded: false, createdUser: false });
    expect(await counts(db)).toEqual(before);
  });
});

// A fixed instant, so that the demo is the same on any day; the 1st, the middle and the 31st of a month (the last one with a DST switch just before).
const NOWS = [Date.UTC(2026, 1, 15, 9), Date.UTC(2026, 2, 1, 9), Date.UTC(2026, 2, 31, 9)];

describe.each(NOWS)('demo timeline, now = %d', (now) => {
  it('gives every candidate an ordered past history, and everything else agrees with it', async () => {
    const db = await createTestDb();
    await seed(db, dir, { now });
    const todayDay = dayOf(now);

    const people = await db.select().from(candidates);
    expect(people).toHaveLength(10);
    const histories = new Map<number, (typeof stageHistory.$inferSelect)[]>();
    const since = new Map<string, number>();
    for (const person of people) {
      const history = await db.select().from(stageHistory).where(eq(stageHistory.candidateId, person.id)).orderBy(asc(stageHistory.id));
      histories.set(person.id, history);
      expect(history.length).toBeGreaterThan(0);
      expect(history[history.length - 1].toStage).toBe(person.stage);
      expect(history[0].toStage).toBe('search');
      expect(person.createdAt).toBe(history[0].at);
      for (let i = 0; i < history.length; i++) {
        if (i > 0) expect(history[i].at).toBeGreaterThan(history[i - 1].at);
        // Midday in the application time zone, at least a day in the past.
        expect(formatDateTime(history[i].at).endsWith(' 12:00')).toBe(true);
        expect(dayOf(history[i].at) < todayDay).toBe(true);
        expect(history[i].at).toBeLessThanOrEqual(now);
      }
      expect(person.updatedAt).toBeGreaterThanOrEqual(person.createdAt);
      since.set(person.lastName, history[history.length - 1].at);
    }
    const rejected = people.find((p) => p.status === 'rejected')!;
    expect(daysOnStage(since.get(rejected.lastName)!, now)).toBeGreaterThan(0);

    const expected: Record<string, number> = { Thapa: 1, Kumar: 4, Mahmood: 5, Hossain: 15, Perera: 18, Santos: 6, Karimov: 35, Rakhimov: 5 };
    for (const [last, days] of Object.entries(expected)) expect(daysOnStage(since.get(last)!, now), last).toBe(days);

    const entryOf = (candidateId: number, stage: string) => dayOf(histories.get(candidateId)!.find((h) => h.toStage === stage)!.at);

    // Every placement agrees with the history: agreed on the day of "employer agreement", start on the day of "working".
    const allPlacements = await db.select().from(placements);
    expect(allPlacements.length).toBeGreaterThan(0);
    for (const placement of allPlacements) {
      expect(placement.agreedAt).toBe(entryOf(placement.candidateId, 'employer_agreement'));
      if (placement.startDate) expect(placement.agreedAt! <= placement.startDate).toBe(true);
      if (histories.get(placement.candidateId)!.some((h) => h.toStage === 'working')) expect(placement.startDate).toBe(entryOf(placement.candidateId, 'working'));
    }

    // Accruals: only the long-working person has received ones; the new one has accruals, none received.
    const idOf = (last: string) => people.find((p) => p.lastName === last)!.id;
    const placementOf = (last: string) => allPlacements.find((p) => p.candidateId === idOf(last))!;
    const accruals = await db.select().from(commissionAccruals);
    const received = accruals.filter((a) => a.status === 'received');
    expect(received.length).toBeGreaterThan(0);
    expect(received.every((a) => a.placementId === placementOf('Van An').id)).toBe(true);
    const fresh = accruals.filter((a) => a.placementId === placementOf('Rakhimov').id);
    expect(fresh.length).toBeGreaterThan(0);
    expect(fresh.every((a) => a.status === 'accrued')).toBe(true);
    // He moves to "commission" no later than the first money received.
    const firstReceived = received.map((a) => a.receivedAt!).sort()[0];
    expect(entryOf(idOf('Van An'), 'commission') <= firstReceived).toBe(true);

    // Every staged expense lies inside its stage: from the entry day up to the next entry day (the current stage: up to today).
    for (const expense of await db.select().from(expenses)) {
      const history = histories.get(expense.candidateId)!;
      const k = history.findIndex((h) => h.toStage === expense.stage);
      expect(k, `expense ${expense.description ?? expense.id}`).toBeGreaterThanOrEqual(0);
      expect(expense.date >= dayOf(history[k].at), String(expense.description)).toBe(true);
      expect(expense.date < (k + 1 < history.length ? dayOf(history[k + 1].at) : addDay(todayDay)), String(expense.description)).toBe(true);
    }
    for (const doc of await db.select().from(documents)) {
      const person = people.find((p) => p.id === doc.candidateId)!;
      // A passport is issued independently of the agency; everything else is obtained after the candidate appears.
      if (doc.type !== 'passport') expect(doc.issuedAt! >= dayOf(person.createdAt), doc.type).toBe(true);
      if (doc.type === 'visa' || doc.type === 'work_permit') expect(doc.issuedAt! >= entryOf(person.id, 'visa_permit'), doc.type).toBe(true);
    }
    const allExpenses = new Map((await db.select().from(expenses)).map((e) => [e.id, e]));
    const refunds = (await db.select().from(reimbursements)).filter((r) => r.expenseId !== null);
    expect(refunds.length).toBeGreaterThan(0);
    for (const r of refunds) expect(r.date >= allExpenses.get(r.expenseId!)!.date).toBe(true);
    for (const d of await db.select().from(deadlines)) {
      if (d.candidateId) expect(d.createdAt).toBeGreaterThanOrEqual(people.find((p) => p.id === d.candidateId)!.createdAt);
    }

    const rows = await attentionList(db, { now, today: todayDay, limit: 20 });
    expect(rows.some((r) => r.name === 'Nguyen Van An')).toBe(false);
    expect(rows[0].daysOnStage).toBe(35);
    expect(rows.every((r) => r.daysOnStage <= 35)).toBe(true);
    expect(rows.some((r) => r.daysOnStage === 15)).toBe(true);
    expect(rows.filter((r) => r.daysOnStage <= 5).length).toBeGreaterThanOrEqual(2);
    expect(rows.filter((r) => r.daysOnStage >= 14 && r.daysOnStage <= 29).length).toBeGreaterThanOrEqual(2);
  });
});

function addDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

describe('HR_SEED_BULK', () => {
  it('is 0 when unset, a whole number 1..100000 when given, refused otherwise', () => {
    expect(bulkCount(undefined)).toBe(0);
    expect(bulkCount(' ')).toBe(0);
    expect(bulkCount('2000')).toBe(2000);
    for (const bad of ['0', '-5', '1.5', 'abc', '100001']) expect(bulkCount(bad)).toBeNull();
  });
});
