import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { createCandidate, changeStage, setStatus } from '@/features/candidates/service';
import { generateAccruals, markReceived, listAccruals } from '@/features/commission/service';
import { addExpense } from '@/features/expenses/service';
import { createEmployer } from '@/features/employers/service';
import { createPlacement } from '@/features/placements/service';
import { createVacancy } from '@/features/vacancies/service';
import { createUser, setRate } from '@/features/settings/service';
import { createTestDb } from '@/test/db';
import type { Reminder } from '@/features/deadlines/reminders';
import { buildTracker } from '@/features/candidates/tracker';
import { createDeadline } from '@/features/deadlines/service';
import { candidates as candidatesTable, documents, stageHistory } from '@/db/schema';
import { and, eq } from 'drizzle-orm';
import { attentionList, commissionForPeriod, expensesForMonth, stageCounts } from './service';

let db: Db;
let userId: number;

beforeEach(async () => {
  db = await createTestDb();
  userId = (await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' })).id;
  await setRate(db, 'EUR', 20_000_000);
});

const person = (firstName: string) => createCandidate(db, { firstName, lastName: 'X', country: 'IN' }, userId);

describe('stageCounts', () => {
  it('counts active candidates per stage, zero for empty stages, ignoring other statuses', async () => {
    const a = await person('A');
    await person('B');
    const c = await person('C');
    const d = await person('D');
    await changeStage(db, { candidateId: a.id, toStage: 'selection' }, userId);
    await changeStage(db, { candidateId: d.id, toStage: 'selection' }, userId);
    await setStatus(db, c.id, 'rejected');
    await setStatus(db, d.id, 'withdrawn');
    const counts = await stageCounts(db);
    expect(counts.search).toBe(1);
    expect(counts.selection).toBe(1);
    expect(counts.housing).toBe(0);
    expect(Object.values(counts).reduce((x, y) => x + y, 0)).toBe(2);
  });
});

describe('expensesForMonth', () => {
  it('sums base amounts of the month only, across candidates', async () => {
    const a = await person('A');
    const b = await person('B');
    const e = (candidateId: number, date: string, amountMinor: number, currency: 'MDL' | 'EUR' = 'MDL') =>
      addExpense(db, { candidateId, category: 'other', date, amountMinor, currency }, userId);
    await e(a.id, '2026-06-01', 1000);
    await e(b.id, '2026-06-30', 500);
    await e(a.id, '2026-06-15', 100, 'EUR');
    await e(a.id, '2026-05-31', 9999);
    await e(b.id, '2026-07-01', 9999);
    expect(await expensesForMonth(db, '2026-06')).toBe(1000 + 500 + 2000);
    expect(await expensesForMonth(db, '2026-08')).toBe(0);
  });
});

describe('commissionForPeriod', () => {
  it('sums accrued and received base amounts of one period', async () => {
    const employer = await createEmployer(db, { name: 'Acme' });
    const vacancy = await createVacancy(db, { employerId: employer.id, title: 'Welder', headcount: 2, defaultCommissionBps: 1000 });
    const mk = async (name: string, salaryMinor: number) => {
      const c = await person(name);
      const p = await createPlacement(db, {
        candidateId: c.id,
        vacancyId: vacancy.id,
        agreedAt: '2026-05-01',
        startDate: '2026-05-01',
        salaryMinor,
        currency: 'MDL',
        commissionBps: 1000,
      });
      await changeStage(db, { candidateId: c.id, toStage: 'working' }, userId);
      await generateAccruals(db, p.id, '2026-06');
    };
    await mk('A', 1_000_000);
    await mk('B', 500_000);
    const [june] = await listAccruals(db, { period: '2026-06' });
    await markReceived(db, june.id, '2026-06-20');

    const totals = await commissionForPeriod(db, '2026-06');
    const all = await listAccruals(db, { period: '2026-06' });
    expect(all).toHaveLength(2);
    expect(totals.accruedBaseMinor).toBe(all.reduce((s, a) => s + a.baseAmountMinor, 0));
    expect(totals.receivedBaseMinor).toBe(june.baseAmountMinor);
    expect(totals.accruedBaseMinor).toBeGreaterThan(totals.receivedBaseMinor);
    expect(await commissionForPeriod(db, '2026-04')).toEqual({ accruedBaseMinor: 0, receivedBaseMinor: 0 });
  });
});

describe('attentionList', () => {
  const DAY = 86_400_000;
  // Noon in Chisinau, far from a day boundary.
  const NOW = Date.UTC(2026, 5, 20, 9, 0);
  const TODAY = '2026-06-20';
  const run = (limit = 10) => attentionList(db, { now: NOW, today: TODAY, limit });
  /** Pins the moment the candidate entered the current stage. */
  const since = (id: number, daysAgo: number) =>
    db.update(stageHistory).set({ at: NOW - daysAgo * DAY }).where(and(eq(stageHistory.roomId, db.roomId), eq(stageHistory.candidateId, id)));

  it('lists active candidates not on the last stage, longest on the stage first, ties by id', async () => {
    const a = await person('A');
    const b = await person('B');
    const c = await person('C');
    const d = await person('D');
    await since(a.id, 3);
    await since(b.id, 12);
    await since(c.id, 12);
    await since(d.id, 1);
    const rows = await run();
    expect(rows.map((r) => [r.name, r.daysOnStage])).toEqual([
      ['B X', 12],
      ['C X', 12],
      ['A X', 3],
      ['D X', 1],
    ]);
    expect(rows[0]).toMatchObject({ candidateId: b.id, country: 'IN', stage: 'search', nextReminder: null, responsibleName: null });
  });

  it('leaves out candidates on the last stage and non-active ones', async () => {
    const a = await person('A');
    const done = await person('Done');
    const rejected = await person('Rejected');
    await db.update(candidatesTable).set({ stage: 'commission' }).where(and(eq(candidatesTable.roomId, db.roomId), eq(candidatesTable.id, done.id)));
    await setStatus(db, rejected.id, 'rejected');
    expect((await run()).map((r) => r.candidateId)).toEqual([a.id]);
  });

  it('respects the limit after sorting', async () => {
    const a = await person('A');
    const b = await person('B');
    await person('C');
    await since(a.id, 2);
    await since(b.id, 9);
    expect((await run(2)).map((r) => r.candidateId)).toEqual([b.id, a.id]);
  });

  it('returns the earliest reminder per candidate without mixing candidates, flags overdue ones, names the responsible', async () => {
    const a = await person('A');
    const b = await person('B');
    const c = await person('C');
    await createDeadline(db, { candidateId: a.id, title: 'Later', dueDate: '2026-07-30' });
    await db.insert(documents).values({
      roomId: db.roomId,
      candidateId: a.id, type: 'visa', title: 'Visa', fileName: 'v.pdf', storedPath: 'x/v.pdf', mimeType: 'application/pdf',
      sizeBytes: 1, expiresAt: '2026-07-05', uploadedByUserId: userId,
    });
    await createDeadline(db, { candidateId: b.id, title: 'Long ago', dueDate: '2026-01-10' });
    await createDeadline(db, { candidateId: b.id, title: 'Next', dueDate: '2026-09-01' });
    await db.update(candidatesTable).set({ responsibleUserId: userId }).where(and(eq(candidatesTable.roomId, db.roomId), eq(candidatesTable.id, c.id)));
    await since(a.id, 5);
    await since(b.id, 4);
    await since(c.id, 3);
    const byId = new Map((await run()).map((r) => [r.candidateId, r]));
    expect(byId.get(a.id)!.nextReminder).toEqual({
      dueDate: '2026-07-05', title: 'Visa', overdue: false, source: 'document', documentType: 'visa',
    });
    expect(byId.get(b.id)!.nextReminder).toMatchObject({ dueDate: '2026-01-10', title: 'Long ago', overdue: true, source: 'manual' });
    expect(byId.get(c.id)!.nextReminder).toBeNull();
    expect(byId.get(c.id)!.responsibleName).toBe('Boss');
    expect(byId.get(a.id)!.responsibleName).toBeNull();
  });

  it('takes the earliest reminder per candidate from a passed, unsorted list', async () => {
    const a = await person('A');
    const b = await person('B');
    const mk = (id: number, candidateId: number, dueDate: string): Reminder => ({
      source: 'manual', id, candidateId, candidateName: null, title: dueDate, dueDate, daysLeft: 0, overdue: dueDate < TODAY,
    });
    const reminders = [mk(1, a.id, '2026-09-01'), mk(2, b.id, '2026-08-01'), mk(3, a.id, '2026-05-01'), mk(4, a.id, '2026-07-01')];
    const byId = new Map((await attentionList(db, { now: NOW, today: TODAY, limit: 10, reminders })).map((r) => [r.candidateId, r]));
    expect(byId.get(a.id)!.nextReminder).toMatchObject({ dueDate: '2026-05-01', overdue: true });
    expect(byId.get(b.id)!.nextReminder).toMatchObject({ dueDate: '2026-08-01', overdue: false });
  });

  it('days on stage equal the tracker value for the same candidate and instant', async () => {
    const a = await person('A');
    await changeStage(db, { candidateId: a.id, toStage: 'selection' }, userId);
    // The first entry (into search) is older than the move; only the move defines the days.
    const [first, move] = await db.select().from(stageHistory).where(and(eq(stageHistory.roomId, db.roomId), eq(stageHistory.candidateId, a.id))).orderBy(stageHistory.id);
    await db.update(stageHistory).set({ at: NOW - 40 * DAY }).where(and(eq(stageHistory.roomId, db.roomId), eq(stageHistory.id, first.id)));
    await db.update(stageHistory).set({ at: NOW - 17 * DAY - 3 * 3_600_000 }).where(and(eq(stageHistory.roomId, db.roomId), eq(stageHistory.id, move.id)));
    const history = await db.select().from(stageHistory).where(and(eq(stageHistory.roomId, db.roomId), eq(stageHistory.candidateId, a.id)));
    const [row] = await run();
    expect(row.daysOnStage).toBe(buildTracker('selection', history, NOW).daysOnCurrent);
    expect(row.daysOnStage).toBe(17);
  });
});
