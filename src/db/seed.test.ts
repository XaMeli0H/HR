import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { and, asc, count, eq, isNotNull } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inRoom, type BaseDb, type Db } from '@/db';
import { bulkCount, DEMO_ROOM_NAME, DORMITORY_BEDS, loadDemo, loadDemoHousing, seed } from '@/db/seed';
import {
  candidates,
  commissionAccruals,
  deadlines,
  documents,
  employers,
  expenses,
  placements,
  reimbursements,
  roomRates,
  roomSettings,
  rooms,
  stageHistory,
  users,
  vacancies,
} from '@/db/schema';
import { createCandidate, listCandidates } from '@/features/candidates/service';
import { housingOverview } from '@/features/housing/queries';
import { daysOnStage } from '@/features/candidates/tracker';
import { attentionList } from '@/features/dashboard/service';
import { listReminders } from '@/features/deadlines/reminders';
import { reminderTitle } from '@/features/deadlines/reminderTitle';
import { createEmployer, listEmployers } from '@/features/employers/service';
import { paybackReport } from '@/features/reports/service';
import { createFirstUser } from '@/features/settings/service';
import { createRoom, getRoom, isRoomEmpty } from '@/features/rooms/service';
import { listVacancies } from '@/features/vacancies/service';
import { addMonths, dayOf, daysBetween, formatDateTime, monthOf, today } from '@/lib/dates';
import { STAGES } from '@/lib/stages';
import { addTestRoom, createBaseTestDb } from '@/test/db';

const ROOM_DATA = [candidates, employers, vacancies, placements, expenses, reimbursements, documents, deadlines, commissionAccruals, stageHistory, roomRates, roomSettings];

type RoomTable = SQLiteTable & { roomId: SQLiteColumn };

/** All rows of a table in the room of `db`. */
function rowsOf<T extends RoomTable>(db: Db, table: T): Promise<T['$inferSelect'][]> {
  return db.select().from(table).where(eq(table.roomId, db.roomId)) as unknown as Promise<T['$inferSelect'][]>;
}

/** Row counts of the room's data tables, then of users and rooms (whole installation). */
async function counts(db: Db): Promise<number[]> {
  const result: number[] = [];
  for (const table of ROOM_DATA) result.push((await db.select({ n: count() }).from(table).where(eq(table.roomId, db.roomId)))[0].n);
  for (const table of [users, rooms]) result.push((await db.select({ n: count() }).from(table))[0].n);
  return result;
}

/** A pristine installation seeded by `seed`; the handle is that of the demo room. */
async function seeded(options: Parameters<typeof seed>[2] = {}): Promise<{ base: BaseDb; db: Db }> {
  const base = await createBaseTestDb();
  const result = await seed(base, dir, options);
  if (!result.roomId) throw new Error('seed made no room');
  return { base, db: inRoom(base, result.roomId) };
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
    const base = await createBaseTestDb();
    const result = await seed(base, dir);
    expect(result).toEqual({ seeded: true, createdUser: true, roomId: expect.any(Number) });
    const db = inRoom(base, result.roomId!);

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
    const left = (await rowsOf(db, documents)).map((d) => daysBetween(today(), d.expiresAt!));
    expect(left.some((d) => d < 0)).toBe(true);
    expect(left.some((d) => d >= 0 && d <= 30)).toBe(true);
    expect(left.some((d) => d > 365)).toBe(true);

    expect(new Set((await rowsOf(db, expenses)).map((e) => e.currency))).toEqual(new Set(['MDL', 'EUR', 'USD']));
    const accruals = await rowsOf(db, commissionAccruals);
    expect(accruals.some((a) => a.status === 'received')).toBe(true);
    expect(accruals.some((a) => a.period === monthOf(today()))).toBe(true);
    expect(accruals.every((a) => a.period <= addMonths(monthOf(today()), 0))).toBe(true);
    expect(await db.select().from(deadlines).where(and(eq(deadlines.roomId, db.roomId), isNotNull(deadlines.doneAt)))).toHaveLength(1);
    expect((await rowsOf(db, placements)).every((p) => !p.startDate || !p.agreedAt || p.agreedAt <= p.startDate)).toBe(true);
    // Only working or ended placements accrue; nobody who left still holds a working placement.
    const allPlacements = await rowsOf(db, placements);
    const statusOf = new Map(allPlacements.map((p) => [p.id, p.status]));
    expect(accruals.every((a) => ['working', 'ended'].includes(statusOf.get(a.placementId)!))).toBe(true);
    const working = new Set(allPlacements.filter((p) => p.status === 'working').map((p) => p.candidateId));
    expect(people.filter((p) => p.status !== 'active').every((p) => !working.has(p.id))).toBe(true);

    const before = await counts(db);
    expect(await seed(base, dir)).toEqual({ seeded: false, createdUser: false });
    expect(await counts(db)).toEqual(before);
  });

  it('makes a host without a room and a room "Демо" marked as loaded', async () => {
    const { base, db } = await seeded();
    const [host] = await base.select().from(users);
    expect(host).toMatchObject({ login: 'demo', roomId: null });
    expect((await base.select().from(users))).toHaveLength(1);
    expect(await base.select().from(rooms)).toEqual([expect.objectContaining({ id: db.roomId, name: DEMO_ROOM_NAME, demo: 'done' })]);
    expect(await getRoom(base, db.roomId)).toMatchObject({ demo: 'done' });
    expect(await isRoomEmpty(db)).toBe(false);
  });

  it('creates the host from the given account', async () => {
    const base = await createBaseTestDb();
    await seed(base, dir, { user: { login: 'ruslan', name: 'Руслан', password: 'correct horse' } });
    const [host] = await base.select().from(users);
    expect(host).toMatchObject({ login: 'ruslan', name: 'Руслан', roomId: null });
  });

  it('refuses an installation that already has an account, changing nothing', async () => {
    const base = await createBaseTestDb();
    await createFirstUser(base, { login: 'real', name: 'Настоящий', password: 'password123' });
    expect(await seed(base, dir)).toEqual({ seeded: false, createdUser: false });
    expect(await base.select().from(rooms)).toEqual([]);
    expect(await base.select().from(users)).toHaveLength(1);
  });

  it('refuses an installation that already has a room, changing nothing', async () => {
    const base = await createBaseTestDb();
    const room = await createRoom(base, 'Рабочая');
    expect(await seed(base, dir)).toEqual({ seeded: false, createdUser: false });
    expect(await base.select().from(users)).toEqual([]);
    expect(await base.select().from(rooms)).toHaveLength(1);
    expect(await isRoomEmpty(inRoom(base, room.id))).toBe(true);
  });
});

describe('loadDemoHousing', () => {
  it('adds the demo housing to a room with people and no housing, once', async () => {
    const base = await createBaseTestDb();
    const host = await createFirstUser(base, { name: 'Хост', login: 'host', password: 'password123' });
    const room = await addTestRoom(base, 'С людьми');
    for (let i = 0; i < 5; i++) {
      await createCandidate(room, { firstName: `Person${i}`, lastName: 'X', country: 'IN' }, host.id);
    }
    expect(await loadDemoHousing(base, room.roomId, host.id, NOWS[0])).toBe('fewPeople');
    await createCandidate(room, { firstName: 'Person5', lastName: 'X', country: 'IN' }, host.id);
    expect(await loadDemoHousing(base, 9999, host.id)).toBe('notFound');

    expect(await loadDemoHousing(base, room.roomId, host.id, NOWS[0])).toBe('loaded');
    const overview = await housingOverview(room, dayOf(NOWS[0]), 14, {});
    expect(overview.locations).toHaveLength(2);
    expect(overview.total.total).toBeGreaterThan(DORMITORY_BEDS);
    expect(overview.total.occupied).toBeGreaterThan(0);

    // The dashboard shows housing reminders with their bed (a reminder without it broke the page).
    const rows = await attentionList(room, { now: NOWS[0], today: dayOf(NOWS[0]), limit: 20 });
    const housing = rows.flatMap((r) => (r.nextReminder && r.nextReminder.source !== 'manual' && r.nextReminder.place ? [r.nextReminder] : []));
    expect(housing.length).toBeGreaterThan(0);
    for (const r of rows) if (r.nextReminder) expect(reminderTitle((key) => key, r.nextReminder)).toBeTruthy();

    expect(await loadDemoHousing(base, room.roomId, host.id, NOWS[0])).toBe('hasHousing');
    expect((await housingOverview(room, dayOf(NOWS[0]), 14, {})).total.total).toBe(overview.total.total);
    // The rest of the room is left alone.
    expect(await listCandidates(room)).toHaveLength(6);
    expect((await getRoom(base, room.roomId))?.demo).toBeNull();
  });
});

describe('loadDemo', () => {
  it('loads the same demo into a second empty room and leaves the first room as it was', async () => {
    const { base, db: first } = await seeded({ now: NOWS[0] });
    const firstCounts = await counts(first);
    const [host] = await base.select().from(users);
    const second = await addTestRoom(base, 'Вторая');

    expect(await loadDemo(base, second.roomId, host.id, { now: NOWS[0] })).toBe('loaded');
    expect((await getRoom(base, second.roomId))?.demo).toBe('done');

    // The same set of rows in both rooms (users and rooms are counted for the whole installation).
    const [a, b] = [await counts(first), await counts(second)];
    expect(b.slice(0, ROOM_DATA.length)).toEqual(a.slice(0, ROOM_DATA.length));
    expect(a.slice(0, ROOM_DATA.length)).toEqual(firstCounts.slice(0, ROOM_DATA.length));
    expect(await listCandidates(second)).toHaveLength(10);
    expect(await listCandidates(first)).toHaveLength(10);
    const names = (db: Db) => listCandidates(db).then((list) => list.map((p) => `${p.firstName} ${p.lastName}`).sort());
    expect(await names(second)).toEqual(await names(first));
    // Rows are separate: no id is shared between the rooms.
    const ids = (await rowsOf(first, candidates)).map((c) => c.id);
    expect((await rowsOf(second, candidates)).some((c) => ids.includes(c.id))).toBe(false);
  });

  it('refuses a room that has data, changing nothing', async () => {
    const { base, db } = await seeded();
    const [host] = await base.select().from(users);
    const before = await counts(db);
    expect(await loadDemo(base, db.roomId, host.id)).toBe('notEmpty');
    expect(await counts(db)).toEqual(before);

    const mine = await addTestRoom(base, 'Моя');
    await createEmployer(mine, { name: 'Мой работодатель' });
    expect(await loadDemo(base, mine.roomId, host.id)).toBe('notEmpty');
    expect(await listEmployers(mine)).toHaveLength(1);
    expect(await listCandidates(mine)).toHaveLength(0);
    expect((await getRoom(base, mine.roomId))?.demo).toBeNull();
  });

  it('answers notFound for a room that does not exist, changing nothing', async () => {
    const { base, db } = await seeded();
    const [host] = await base.select().from(users);
    const before = await counts(db);
    expect(await loadDemo(base, 9999, host.id)).toBe('notFound');
    expect(await counts(db)).toEqual(before);
    expect(await base.select().from(rooms)).toHaveLength(1);
  });
});

// A fixed instant, so that the demo is the same on any day; the 1st, the middle and the 31st of a month (the last one with a DST switch just before).
const NOWS = [Date.UTC(2026, 1, 15, 9), Date.UTC(2026, 2, 1, 9), Date.UTC(2026, 2, 31, 9)];

describe.each(NOWS)('demo timeline, now = %d', (now) => {
  it('gives every candidate an ordered past history, and everything else agrees with it', async () => {
    const { db } = await seeded({ now });
    const todayDay = dayOf(now);

    const people = await rowsOf(db, candidates);
    expect(people).toHaveLength(10);
    const histories = new Map<number, (typeof stageHistory.$inferSelect)[]>();
    const since = new Map<string, number>();
    for (const person of people) {
      const history = await db.select().from(stageHistory).where(and(eq(stageHistory.roomId, db.roomId), eq(stageHistory.candidateId, person.id))).orderBy(asc(stageHistory.id));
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
    const allPlacements = await rowsOf(db, placements);
    expect(allPlacements.length).toBeGreaterThan(0);
    for (const placement of allPlacements) {
      expect(placement.agreedAt).toBe(entryOf(placement.candidateId, 'employer_agreement'));
      if (placement.startDate) expect(placement.agreedAt! <= placement.startDate).toBe(true);
      if (histories.get(placement.candidateId)!.some((h) => h.toStage === 'working')) expect(placement.startDate).toBe(entryOf(placement.candidateId, 'working'));
    }

    // Accruals: only the long-working person has received ones; the new one has accruals, none received.
    const idOf = (last: string) => people.find((p) => p.lastName === last)!.id;
    const placementOf = (last: string) => allPlacements.find((p) => p.candidateId === idOf(last))!;
    const accruals = await rowsOf(db, commissionAccruals);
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
    for (const expense of await rowsOf(db, expenses)) {
      const history = histories.get(expense.candidateId)!;
      const k = history.findIndex((h) => h.toStage === expense.stage);
      expect(k, `expense ${expense.description ?? expense.id}`).toBeGreaterThanOrEqual(0);
      expect(expense.date >= dayOf(history[k].at), String(expense.description)).toBe(true);
      expect(expense.date < (k + 1 < history.length ? dayOf(history[k + 1].at) : addDay(todayDay)), String(expense.description)).toBe(true);
    }
    for (const doc of await rowsOf(db, documents)) {
      const person = people.find((p) => p.id === doc.candidateId)!;
      // A passport is issued independently of the agency; everything else is obtained after the candidate appears.
      if (doc.type !== 'passport') expect(doc.issuedAt! >= dayOf(person.createdAt), doc.type).toBe(true);
      if (doc.type === 'visa' || doc.type === 'work_permit') expect(doc.issuedAt! >= entryOf(person.id, 'visa_permit'), doc.type).toBe(true);
    }
    const allExpenses = new Map((await rowsOf(db, expenses)).map((e) => [e.id, e]));
    const refunds = (await rowsOf(db, reimbursements)).filter((r) => r.expenseId !== null);
    expect(refunds.length).toBeGreaterThan(0);
    for (const r of refunds) expect(r.date >= allExpenses.get(r.expenseId!)!.date).toBe(true);
    for (const d of await rowsOf(db, deadlines)) {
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
