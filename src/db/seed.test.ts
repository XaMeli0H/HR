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
import { addMonths, dayOf, daysBetween, monthOf, today } from '@/lib/dates';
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

describe('demo timeline', () => {
  it('gives every candidate an ordered past history with believable days on the stage', async () => {
    const db = await createTestDb();
    const now = Date.now();
    await seed(db, dir, { now });

    const people = await db.select().from(candidates);
    expect(people).toHaveLength(10);
    const since = new Map<string, number>();
    for (const person of people) {
      const history = await db.select().from(stageHistory).where(eq(stageHistory.candidateId, person.id)).orderBy(asc(stageHistory.id));
      expect(history.length).toBeGreaterThan(0);
      expect(history[history.length - 1].toStage).toBe(person.stage);
      expect(history[0].toStage).toBe('search');
      expect(person.createdAt).toBe(history[0].at);
      for (let i = 1; i < history.length; i++) expect(history[i].at).toBeGreaterThan(history[i - 1].at);
      expect(history[history.length - 1].at).toBeLessThanOrEqual(now);
      expect(person.updatedAt).toBeGreaterThanOrEqual(person.createdAt);
      since.set(person.lastName, history[history.length - 1].at);
    }
    const rejected = people.find((p) => p.status === 'rejected')!;
    expect(daysOnStage(since.get(rejected.lastName)!, now)).toBeGreaterThan(0);

    const [rakhimov] = await db.select().from(placements).where(eq(placements.candidateId, people.find((p) => p.lastName === 'Rakhimov')!.id));
    const expected: Record<string, number> = {
      Thapa: 1,
      Kumar: 4,
      Mahmood: 5,
      Hossain: 15,
      Perera: 18,
      Santos: 6,
      Karimov: 35,
      Rakhimov: daysBetween(rakhimov.startDate!, dayOf(now)),
      'Van An': 60,
    };
    for (const [last, days] of Object.entries(expected)) expect(daysOnStage(since.get(last)!, now), last).toBe(days);

    // Working and commission: the history agrees with the placements.
    for (const last of ['Rakhimov', 'Van An']) {
      const person = people.find((p) => p.lastName === last)!;
      const [placement] = await db.select().from(placements).where(eq(placements.candidateId, person.id));
      const working = (await db.select().from(stageHistory).where(eq(stageHistory.candidateId, person.id))).find((h) => h.toStage === 'working')!;
      expect(dayOf(working.at)).toBe(placement.startDate);
    }

    const rows = await attentionList(db, { now, today: dayOf(now), limit: 20 });
    expect(rows.some((r) => r.name === 'Nguyen Van An')).toBe(false);
    // The only longer one is the person already working (their start date is fixed by the placement).
    const beforeWork = rows.filter((r) => r.stage !== 'working');
    expect(beforeWork[0].daysOnStage).toBe(35);
    expect(rows.some((r) => r.daysOnStage === 15)).toBe(true);
    expect(rows.filter((r) => r.daysOnStage <= 5).length).toBeGreaterThanOrEqual(2);
    expect(rows.filter((r) => r.daysOnStage >= 14 && r.daysOnStage <= 29).length).toBeGreaterThanOrEqual(2);
  });
});

describe('HR_SEED_BULK', () => {
  it('is 0 when unset, a whole number 1..100000 when given, refused otherwise', () => {
    expect(bulkCount(undefined)).toBe(0);
    expect(bulkCount(' ')).toBe(0);
    expect(bulkCount('2000')).toBe(2000);
    for (const bad of ['0', '-5', '1.5', 'abc', '100001']) expect(bulkCount(bad)).toBeNull();
  });
});
