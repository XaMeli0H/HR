import { createTranslator } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseDb, Db } from '@/db';
import type { SessionUser } from '@/lib/auth';
import { archiveEmployer, createEmployer } from '@/features/employers/service';
import { createCandidate, listCandidates, setStatus } from '@/features/candidates/service';
import { addExpense } from '@/features/expenses/service';
import { createUser } from '@/features/settings/service';
import { loadMessages } from '@/i18n/messages';
import { today } from '@/lib/dates';
import { addTestRoom, createBaseTestDb } from '@/test/db';

// Only the session and the request locale are mocked; the app database is a fresh in-memory one.
const currentUser = vi.hoisted(() => ({ value: null as SessionUser | null }));
vi.mock(import('@/lib/auth'), async (importOriginal) => ({
  ...(await importOriginal()),
  getCurrentUser: async () => currentUser.value,
}));
vi.mock('next-intl/server', async () => ({
  getTranslations: async () =>
    createTranslator({ locale: 'ru', messages: await loadMessages('ru') }) as unknown as (key: string) => string,
}));

const { GET } = await import('./route');

const appDb = globalThis as unknown as { hrDb?: BaseDb };
let base: BaseDb;
let db: Db;
let boss: SessionUser;

beforeEach(async () => {
  base = await createBaseTestDb();
  appDb.hrDb = base;
  db = await addTestRoom(base, 'Room A');
  const user = await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' });
  boss = { ...user, isHost: false, roomId: db.roomId, roomName: 'Room A' };
  const spender = await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, user.id);
  const formula = await createCandidate(db, { firstName: '=Evil', lastName: 'Name', country: 'IN' }, user.id);
  await addExpense(db, { candidateId: spender.id, category: 'flight', date: '2026-03-10', amountMinor: 1_175_500, currency: 'MDL' }, user.id);
  await addExpense(db, { candidateId: formula.id, category: 'visa', date: '2026-05-10', amountMinor: 885_500, currency: 'MDL' }, user.id);
  currentUser.value = boss;
});

afterEach(() => {
  delete appDb.hrDb;
});

/** `Response.text()` drops a leading BOM, so decode the bytes keeping it. */
const textOf = async (response: Response) =>
  new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer());

const get = (report: string, query = '') =>
  GET(new Request(`http://localhost/api/reports/${report}${query}`), { params: Promise.resolve({ report }) });

describe('GET /api/reports/[report]', () => {
  it('answers 401 without a session', async () => {
    currentUser.value = null;
    expect((await get('payback')).status).toBe(401);
  });

  it('answers 401 for a host who has not entered a room', async () => {
    currentUser.value = { id: 99, login: 'host', name: 'Host', isHost: true, roomId: null, roomName: null };
    expect((await get('payback')).status).toBe(401);
  });

  it('reports only the data of the room of the user, never another room', async () => {
    const other = await addTestRoom(base, 'Room B');
    const spy = await createUser(other, { login: 'spy', name: 'Spy', password: 'password1' });
    currentUser.value = { ...spy, isHost: false, roomId: other.roomId, roomName: 'Room B' };
    const body = await textOf(await get('payback'));
    expect(body).not.toContain('Ravi Kumar');
    expect(body).not.toContain('Evil');
    expect(body.endsWith('\r\nИтого;"0,00";"0,00";"0,00";"0,00";"0,00"\r\n')).toBe(true);
    expect(await textOf(await get('expenses'))).not.toContain('Перелёт');
  });

  it('answers 404 for an unknown report', async () => {
    expect((await get('secrets')).status).toBe(404);
  });

  it('serves the payback CSV with Excel-friendly format and download headers', async () => {
    const response = await get('payback');
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('Content-Disposition')).toBe(`attachment; filename="payback-${today()}.csv"`);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const body = await textOf(response);
    expect(body.startsWith('﻿Кандидат;Расходы;Возвращено;Начислено;Получено;Баланс\r\n')).toBe(true);
    // the formula-looking name is guarded; money is a plain decimal with a dot
    expect(body.indexOf('Ravi Kumar')).toBeLessThan(body.indexOf("'=Evil Name")); // worst balance first
    expect(body).toContain('\r\n\'=Evil Name;"8855,00";"0,00";"0,00";"0,00";"-8855,00"\r\n');
    expect(body).toContain('\r\nRavi Kumar;"11755,00";"0,00";"0,00";"0,00";"-11755,00"\r\n');
    expect(body.endsWith('\r\nИтого;"20610,00";"0,00";"0,00";"0,00";"-20610,00"\r\n')).toBe(true);
  });

  it('keeps the period filter for the expenses CSV', async () => {
    const body = await textOf(await get('expenses', '?from=2026-05-01&to=2026-05-31'));
    expect(body).toContain('Виза;"8855,00"');
    expect(body).not.toContain('Перелёт');
    expect(body.endsWith('Итого;;"8855,00"\r\n')).toBe(true);
  });

  it('serves the funnel CSV with the by-status totals', async () => {
    const body = await textOf(await get('funnel'));
    expect(body).toContain('\r\nПоиск;2;2\r\n');
    expect(body).toContain('\r\nИтого;2;\r\n');
    expect(body.endsWith('\r\nВ работе;2;\r\nВ архиве;0;\r\nОтказ;0;\r\nОтказался сам;0;\r\n')).toBe(true);
  });

  it('guards a numeric-looking employer name and totals the employers CSV', async () => {
    await createEmployer(db, { name: '-5' });
    const body = await textOf(await get('employers'));
    expect(body).toContain("\r\n'-5;0;0;\"0,00\";\"0,00\"\r\n");
    expect(body.endsWith('\r\nИтого;0;0;"0,00";"0,00"\r\n')).toBe(true);
  });

  it('the payback and employers CSV follow the "include inactive" switch, totals included', async () => {
    const [ravi] = await listCandidates(db, { q: 'ravi' });
    await setStatus(db, ravi.id, 'archived');
    const active = await textOf(await get('payback'));
    expect(active).not.toContain('Ravi Kumar');
    expect(active.endsWith('\r\nИтого;"8855,00";"0,00";"0,00";"0,00";"-8855,00"\r\n')).toBe(true);
    const all = await textOf(await get('payback', '?inactive=1'));
    expect(all).toContain('Ravi Kumar');
    expect(all.endsWith('\r\nИтого;"20610,00";"0,00";"0,00";"0,00";"-20610,00"\r\n')).toBe(true);

    const old = await createEmployer(db, { name: 'Old SRL' });
    await archiveEmployer(db, old.id);
    expect(await textOf(await get('employers'))).not.toContain('Old SRL');
    expect(await textOf(await get('employers', '?inactive=1'))).toContain('Old SRL');
  });
});
