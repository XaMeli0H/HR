import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { and, asc, count, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inRoom, type Db } from '@/db';
import { candidates, commissionAccruals, expenses, placements, roomRates, stageHistory } from '@/db/schema';
import { seed } from '@/db/seed';
import { stageCounts } from '@/features/dashboard/service';
import { listCandidateOptions, listCandidatesPage } from '@/features/candidates/service';
import { listReminders } from '@/features/deadlines/reminders';
import { listEmployersPage } from '@/features/employers/service';
import { listExpensesPage } from '@/features/expenses/service';
import { employersReport, paybackReport } from '@/features/reports/service';
import { today } from '@/lib/dates';
import { percentOf, toBase } from '@/lib/money';
import { createBaseTestDb } from '@/test/db';
import { DORMITORY_BEDS } from '@/db/seed';
import { housingEconomics } from '@/features/housing/economics';
import { findPlaces, housingOverview } from '@/features/housing/queries';
import { housingTimeline } from '@/features/housing/timeline';
import { addDays } from '@/features/housing/status';

/*
 * The system at the size the owner asked about: the demo data plus 2000 people
 * the agency worked with in the past. One seeded database for the whole file.
 * Each call must finish in under 2 s: a generous bound that catches per-row
 * queries (N+1), not micro-performance.
 */
const BULK = 2000;
const LIMIT_MS = 2000;

let db: Db;
let dir: string;
let seedMs = 0;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'hr-scale-'));
  const base = await createBaseTestDb();
  const started = performance.now();
  const result = await seed(base, dir, { bulk: BULK });
  expect(result).toEqual({ seeded: true, createdUser: true, roomId: expect.any(Number) });
  db = inRoom(base, result.roomId!);
  seedMs = performance.now() - started;
}, 60_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/**
 * Runs `fn`, asserts it took under LIMIT_MS and returns its result. A call over
 * the limit is run once more and the faster run counts: a one-off stall of the
 * machine (GC, a busy CPU while the rest of the suite runs) passes, a query that
 * is really slow fails both runs. The calls only read, so a repeat is harmless.
 */
async function timed<T>(fn: () => Promise<T>): Promise<T> {
  let started = performance.now();
  let result = await fn();
  let elapsed = performance.now() - started;
  if (elapsed >= LIMIT_MS) {
    started = performance.now();
    result = await fn();
    elapsed = Math.min(elapsed, performance.now() - started);
  }
  expect(elapsed).toBeLessThan(LIMIT_MS);
  return result;
}

async function inactiveIds(): Promise<Set<number>> {
  const rows = await db.select({ id: candidates.id, status: candidates.status }).from(candidates)
    .where(eq(candidates.roomId, db.roomId));
  return new Set(rows.filter((r) => r.status !== 'active').map((r) => r.id));
}

describe(`at ${BULK} past candidates`, () => {
  it('the bulk seed is fast and mostly archived', async () => {
    expect(seedMs).toBeLessThan(30_000);
    const byStatus = await db
      .select({ status: candidates.status, n: count() })
      .from(candidates)
      .where(eq(candidates.roomId, db.roomId))
      .groupBy(candidates.status);
    const n = Object.fromEntries(byStatus.map((r) => [r.status, r.n]));
    expect(n.archived + n.rejected + n.withdrawn).toBeGreaterThanOrEqual(BULK);
    expect(n.archived).toBeGreaterThan(n.rejected + n.withdrawn);
    expect(n.rejected).toBeGreaterThan(0);
    expect(n.withdrawn).toBeGreaterThan(0);
  });

  it('the bulk rows keep every invariant the services enforce', async () => {
    expect(await db.all(sql`PRAGMA foreign_key_check`)).toEqual([]);
    const rates = Object.fromEntries((await db.select().from(roomRates).where(eq(roomRates.roomId, db.roomId))).map((r) => [r.currency, r.rateMicro]));
    const rate = (c: string) => (c === 'MDL' ? 1_000_000 : rates[c]);

    for (const e of await db.select().from(expenses).where(eq(expenses.roomId, db.roomId))) {
      expect(Number.isSafeInteger(e.amountMinor) && e.amountMinor > 0).toBe(true);
      expect(e.baseAmountMinor).toBe(toBase(e.amountMinor, rate(e.currency)));
    }
    for (const a of await db.select().from(commissionAccruals).where(eq(commissionAccruals.roomId, db.roomId))) {
      expect(a.amountMinor).toBe(percentOf(a.baseMinor, a.commissionBps));
      expect(a.baseAmountMinor).toBe(toBase(a.amountMinor, rate(a.currency)));
      if (a.status === 'received') expect(a.receivedAt! <= today()).toBe(true);
    }
    for (const p of await db.select().from(placements).where(and(eq(placements.roomId, db.roomId), eq(placements.status, 'ended')))) {
      expect(p.agreedAt <= p.startDate! && p.startDate! <= p.endDate! && p.endDate! <= today()).toBe(true);
    }

    // History: ascending per candidate (the demo data walks several stages within one ms), starts at search with no previous stage, ends at the current stage.
    const history = await db.select().from(stageHistory).where(eq(stageHistory.roomId, db.roomId)).orderBy(asc(stageHistory.candidateId), asc(stageHistory.id));
    const stageOf = new Map((await db.select({ id: candidates.id, stage: candidates.stage }).from(candidates).where(eq(candidates.roomId, db.roomId))).map((c) => [c.id, c.stage]));
    const last = new Map<number, (typeof history)[number]>();
    for (const h of history) {
      const prev = last.get(h.candidateId);
      if (prev) {
        expect(h.at).toBeGreaterThanOrEqual(prev.at);
        expect(h.fromStage).toBe(prev.toStage);
      } else {
        expect(h.fromStage).toBeNull();
        expect(h.toStage).toBe('search');
      }
      last.set(h.candidateId, h);
    }
    for (const [id, h] of last) expect(h.toStage).toBe(stageOf.get(id));
  });

  it('the default candidates list returns only active people, 50 per page', async () => {
    const page = await timed(() => listCandidatesPage(db, {}));
    expect(page.rows.length).toBeLessThanOrEqual(50);
    expect(page.rows.every((c) => c.status === 'active')).toBe(true);
    expect(page.hidden).toBeGreaterThanOrEqual(BULK);
  });

  it('"all" reports every person; a later page is a full slice', async () => {
    const all = await timed(() => listCandidatesPage(db, { status: 'all', page: 7 }));
    expect(all.total).toBeGreaterThanOrEqual(BULK);
    expect(all.page).toBe(7);
    expect(all.rows).toHaveLength(50);
  });

  it('a surname search finds an archived person', async () => {
    const [person] = await db
      .select({ id: candidates.id, lastName: candidates.lastName })
      .from(candidates)
      .where(and(eq(candidates.roomId, db.roomId), eq(candidates.status, 'archived')))
      .limit(1);
    const found = await timed(() => listCandidatesPage(db, { q: person.lastName.toLocaleUpperCase(), status: 'all' }));
    expect(found.rows.map((c) => c.id)).toContain(person.id);
    const hiddenByDefault = await timed(() => listCandidatesPage(db, { q: person.lastName }));
    expect(hiddenByDefault.rows.map((c) => c.id)).not.toContain(person.id);
    expect(hiddenByDefault.hidden).toBeGreaterThan(0);
  });

  it('the default candidates list has at most one page and no inactive candidate, and so does the candidate picker', async () => {
    const inactive = await inactiveIds();
    const page = await timed(() => listCandidatesPage(db, {}));
    expect(page.rows.length).toBeLessThanOrEqual(50);
    expect(page.rows.some((c) => inactive.has(c.id))).toBe(false);
    const options = await timed(() => listCandidateOptions(db));
    expect(options.some((o) => inactive.has(o.id))).toBe(false);
  });

  it('the dashboard stage counters count active candidates only', async () => {
    const counters = await timed(() => stageCounts(db));
    const [{ n }] = await db.select({ n: count() }).from(candidates).where(and(eq(candidates.roomId, db.roomId), eq(candidates.status, 'active')));
    expect(Object.values(counters).reduce((a, b) => a + b, 0)).toBe(n);
    const [{ all }] = await db.select({ all: count() }).from(candidates).where(eq(candidates.roomId, db.roomId));
    expect(all).toBeGreaterThanOrEqual(BULK);
    expect(n).toBeLessThan(all);
  });

  it('listReminders returns no reminder for an inactive candidate', async () => {
    const inactive = await inactiveIds();
    const reminders = await timed(() => listReminders(db, { today: today(), horizonDays: null }));
    expect(reminders.length).toBeGreaterThan(0);
    expect(reminders.some((r) => r.candidateId !== null && inactive.has(r.candidateId))).toBe(false);
  });

  it('the payback report with inactive people has every person, and its totals are the sums of its rows', async () => {
    const report = await timed(() => paybackReport(db, { onlyActive: false }));
    expect(report.rows.length).toBeGreaterThanOrEqual(BULK);
    const keys = ['expensesBaseMinor', 'reimbursedBaseMinor', 'accruedBaseMinor', 'receivedBaseMinor', 'balanceMinor'] as const;
    for (const key of keys) expect(report.totals[key]).toBe(report.rows.reduce((sum, r) => sum + r[key], 0));
    const active = await timed(() => paybackReport(db, { onlyActive: true }));
    expect(active.rows.length).toBeLessThan(50);
  });

  it('the employers list, the employers report and the expenses page stay fast', async () => {
    const employers = await timed(() => listEmployersPage(db, {}));
    expect(employers.hidden).toBeGreaterThan(0);
    const report = await timed(() => employersReport(db, { onlyActive: true }));
    expect(report.rows.length).toBe(employers.total);
    const page = await timed(() => listExpensesPage(db, {}));
    expect(page.rows).toHaveLength(50);
    const [{ total }] = await db.select({ total: sql<number>`sum(${expenses.baseAmountMinor})` }).from(expenses).where(eq(expenses.roomId, db.roomId));
    expect(page.totalBaseMinor).toBe(Number(total));
  });

  it('housing: the dashboard and the search over 200+ beds answer well under a minute', async () => {
    const date = today();
    const overview = await timed(() => housingOverview(db, date, 30));
    expect(overview.total.total).toBeGreaterThanOrEqual(DORMITORY_BEDS);
    expect(overview.total.reserved + overview.total.free).toBeGreaterThan(100);
    await timed(() => housingEconomics(db, overview.views, date));
    const places = await timed(() => findPlaces(db, { count: 12, fromDate: addDays(date, 3), toDate: addDays(date, 90), kind: 'male' }));
    expect(places.reduce((n, p) => n + p.free, 0)).toBeGreaterThanOrEqual(12);
    const filtered = await timed(() => housingOverview(db, date, 30, { status: 'free', ownership: 'own' }));
    expect(filtered.total.total).toBe(filtered.total.free);
    const timeline = await timed(() => housingTimeline(db, date, 60));
    expect(timeline.rows.length).toBeGreaterThanOrEqual(DORMITORY_BEDS);
  });
});
