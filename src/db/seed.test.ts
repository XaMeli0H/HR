import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { seed } from '@/db/seed';
import { listCandidates } from '@/features/candidates/service';
import { listReminders } from '@/features/deadlines/reminders';
import { listEmployers } from '@/features/employers/service';
import { paybackReport } from '@/features/reports/service';
import { listVacancies } from '@/features/vacancies/service';
import { createTestDb } from '@/test/db';
import { today } from '@/lib/dates';
import { STAGES } from '@/lib/stages';

let dir: string;
let db: Db;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'hr-seed-'));
  db = await createTestDb();
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('seed', () => {
  it('fills an empty database with consistent demo data', async () => {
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
  });

  it('changes nothing when run again', async () => {
    const before = (await listCandidates(db)).length;
    expect(await seed(db, dir)).toEqual({ seeded: false, createdUser: false });
    expect(await listCandidates(db)).toHaveLength(before);
  });
});
