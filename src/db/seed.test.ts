import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { count, isNotNull } from 'drizzle-orm';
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
  users,
  vacancies,
} from '@/db/schema';
import { listCandidates } from '@/features/candidates/service';
import { listReminders } from '@/features/deadlines/reminders';
import { createEmployer, listEmployers } from '@/features/employers/service';
import { paybackReport } from '@/features/reports/service';
import { createUser } from '@/features/settings/service';
import { listVacancies } from '@/features/vacancies/service';
import { addMonths, daysBetween, monthOf, today } from '@/lib/dates';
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

describe('HR_SEED_BULK', () => {
  it('is 0 when unset, a whole number 1..100000 when given, refused otherwise', () => {
    expect(bulkCount(undefined)).toBe(0);
    expect(bulkCount(' ')).toBe(0);
    expect(bulkCount('2000')).toBe(2000);
    for (const bad of ['0', '-5', '1.5', 'abc', '100001']) expect(bulkCount(bad)).toBeNull();
  });
});
