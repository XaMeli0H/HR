import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { AppError } from '@/lib/action';
import { createTestDb } from '@/test/db';
import { changeStage, createCandidate } from '../candidates/service';
import { cancelPlacement, createPlacement, endPlacement } from '../placements/service';
import { createUser } from '../settings/service';
import { createVacancy, getVacancy } from '../vacancies/service';
import {
  archiveEmployer,
  createEmployer,
  deleteEmployer,
  getEmployer,
  listEmployerOptions,
  listEmployers,
  listEmployersPage,
  unarchiveEmployer,
  updateEmployer,
} from './service';

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
});

describe('createEmployer / getEmployer', () => {
  it('creates, trims and reads back with empty optionals as null', async () => {
    const created = await createEmployer(db, { name: '  Агро Плюс  ', idno: '1002600', address: ' ' });
    const read = await getEmployer(db, created.id);
    expect(read).toMatchObject({ name: 'Агро Плюс', idno: '1002600', address: null, contactEmail: null });
    expect(read?.createdAt).toBeGreaterThan(0);
  });

  it('returns null for an unknown id', async () => {
    expect(await getEmployer(db, 999)).toBeNull();
  });
});

describe('updateEmployer', () => {
  it('changes fields', async () => {
    const { id } = await createEmployer(db, { name: 'A' });
    await updateEmployer(db, id, { name: 'B', contactName: 'Ion' });
    expect(await getEmployer(db, id)).toMatchObject({ name: 'B', contactName: 'Ion' });
  });

  it('refuses an unknown employer', async () => {
    await expect(updateEmployer(db, 999, { name: 'x' })).rejects.toThrow(new AppError('employers.errors.notFound'));
  });
});

describe('listEmployers', () => {
  it('finds Cyrillic names regardless of case and counts vacancies', async () => {
    const a = await createEmployer(db, { name: 'Агро Плюс', contactName: 'Иван' });
    await createEmployer(db, { name: 'Build SRL', idno: '555' });
    await createVacancy(db, { employerId: a.id, title: 'Водитель' });

    expect((await listEmployers(db, { q: 'АГРО' })).map((e) => e.name)).toEqual(['Агро Плюс']);
    expect((await listEmployers(db, { q: 'иван' })).map((e) => e.name)).toEqual(['Агро Плюс']);
    expect((await listEmployers(db, { q: '555' })).map((e) => e.name)).toEqual(['Build SRL']);
    const all = await listEmployers(db);
    expect(all).toHaveLength(2);
    expect(all.find((e) => e.id === a.id)?.vacancyCount).toBe(1);
  });
});

describe('listEmployers vacancyCount', () => {
  it('counts vacancies per employer, including zero', async () => {
    const a = await createEmployer(db, { name: 'A' });
    const b = await createEmployer(db, { name: 'B' });
    const c = await createEmployer(db, { name: 'C' });
    await createVacancy(db, { employerId: b.id, title: 'x' });
    await createVacancy(db, { employerId: b.id, title: 'y', status: 'closed' });
    const counts = Object.fromEntries((await listEmployers(db)).map((e) => [e.id, e.vacancyCount]));
    expect(counts).toEqual({ [a.id]: 0, [b.id]: 2, [c.id]: 0 });
  });
});

describe('deleteEmployer', () => {
  it('deletes an employer without vacancies', async () => {
    const { id } = await createEmployer(db, { name: 'A' });
    await deleteEmployer(db, id);
    expect(await getEmployer(db, id)).toBeNull();
  });

  it('refuses while the employer has vacancies', async () => {
    const { id } = await createEmployer(db, { name: 'A' });
    await createVacancy(db, { employerId: id, title: 'Cook', status: 'closed' });
    await expect(deleteEmployer(db, id)).rejects.toThrow(new AppError('employers.errors.hasVacancies'));
    expect(await getEmployer(db, id)).not.toBeNull();
  });

  it('refuses an unknown employer', async () => {
    await expect(deleteEmployer(db, 999)).rejects.toThrow(new AppError('employers.errors.notFound'));
  });
});

describe('archiveEmployer', () => {
  let userId: number;
  let ravi: number;
  beforeEach(async () => {
    userId = (await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' })).id;
    ravi = (await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, userId)).id;
  });

  it('refuses while a vacancy has an agreed or working placement; allows it once it is ended', async () => {
    const { id } = await createEmployer(db, { name: 'A' });
    const vacancy = await createVacancy(db, { employerId: id, title: 'Picker', salaryMinor: 1_000_000, defaultCommissionBps: 1000 });
    const placement = await createPlacement(db, { candidateId: ravi, vacancyId: vacancy.id, agreedAt: '2026-11-01', startDate: '2026-11-02' });
    await expect(archiveEmployer(db, id)).rejects.toThrow(new AppError('employers.errors.hasActivePlacements'));
    await changeStage(db, { candidateId: ravi, toStage: 'working' }, userId);
    await expect(archiveEmployer(db, id)).rejects.toThrow(new AppError('employers.errors.hasActivePlacements'));
    expect((await getEmployer(db, id))?.archivedAt).toBeNull();
    await endPlacement(db, placement.id, '2026-11-20');
    expect((await archiveEmployer(db, id)).archivedAt).toBeGreaterThan(0);
  });

  it('a cancelled placement does not block it', async () => {
    const { id } = await createEmployer(db, { name: 'A' });
    const vacancy = await createVacancy(db, { employerId: id, title: 'Picker', salaryMinor: 1_000_000, defaultCommissionBps: 1000 });
    const placement = await createPlacement(db, { candidateId: ravi, vacancyId: vacancy.id, agreedAt: '2026-11-01' });
    await cancelPlacement(db, placement.id);
    expect((await archiveEmployer(db, id)).archivedAt).not.toBeNull();
  });

  it('closes the open vacancies of that employer only, and unarchive keeps them closed', async () => {
    const a = await createEmployer(db, { name: 'A' });
    const b = await createEmployer(db, { name: 'B' });
    const a1 = await createVacancy(db, { employerId: a.id, title: 'a1' });
    const a2 = await createVacancy(db, { employerId: a.id, title: 'a2', status: 'closed' });
    const b1 = await createVacancy(db, { employerId: b.id, title: 'b1' });
    await archiveEmployer(db, a.id);
    expect((await getVacancy(db, a1.id))?.status).toBe('closed');
    expect((await getVacancy(db, a2.id))?.status).toBe('closed');
    expect((await getVacancy(db, b1.id))?.status).toBe('open');
    expect((await unarchiveEmployer(db, a.id)).archivedAt).toBeNull();
    expect((await getVacancy(db, a1.id))?.status).toBe('closed');
  });

  it('refuses an unknown employer', async () => {
    await expect(archiveEmployer(db, 999)).rejects.toThrow(new AppError('employers.errors.notFound'));
    await expect(unarchiveEmployer(db, 999)).rejects.toThrow(new AppError('employers.errors.notFound'));
  });

  it('the list hides archived employers by default and counts them; the switch includes them', async () => {
    const a = await createEmployer(db, { name: 'Агро' });
    const b = await createEmployer(db, { name: 'Build' });
    await createVacancy(db, { employerId: b.id, title: 'x' });
    await createVacancy(db, { employerId: b.id, title: 'y' });
    await archiveEmployer(db, b.id);
    const page = await listEmployersPage(db, {});
    expect(page.rows.map((e) => e.id)).toEqual([a.id]);
    expect(page.hidden).toBe(1);
    const all = await listEmployersPage(db, { includeArchived: true });
    expect(all.rows.map((e) => [e.id, e.vacancyCount])).toEqual([
      [b.id, 2],
      [a.id, 0],
    ]);
    expect(all.hidden).toBe(0);
    expect((await listEmployersPage(db, { q: 'build' })).hidden).toBe(1);
  });

  it('the employer picker offers non-archived employers only', async () => {
    const a = await createEmployer(db, { name: 'Агро' });
    const b = await createEmployer(db, { name: 'Build' });
    await archiveEmployer(db, b.id);
    expect(await listEmployerOptions(db)).toEqual([{ id: a.id, name: 'Агро', archived: false }]);
    expect(await listEmployerOptions(db, b.id)).toEqual([
      { id: a.id, name: 'Агро', archived: false },
      { id: b.id, name: 'Build', archived: true },
    ]);
  });
});

describe('listEmployersPage pages', () => {
  it('returns the requested slice and the total; vacancy counts belong to their own employer', async () => {
    const ids: number[] = [];
    for (let i = 0; i < 120; i++) ids.push((await createEmployer(db, { name: `E${i}` })).id);
    await createVacancy(db, { employerId: ids[0], title: 'x' });
    await createVacancy(db, { employerId: ids[0], title: 'y' });
    await createVacancy(db, { employerId: ids[119], title: 'z' });
    const first = await listEmployersPage(db, { page: 1 });
    expect(first).toMatchObject({ total: 120, page: 1, pageCount: 3 });
    expect(first.rows).toHaveLength(50);
    expect(first.rows[0]).toMatchObject({ id: ids[119], vacancyCount: 1 });
    const last = await listEmployersPage(db, { page: 3 });
    expect(last.rows).toHaveLength(20);
    expect(last.rows.at(-1)).toMatchObject({ id: ids[0], vacancyCount: 2 });
    expect(last.rows[0]).toMatchObject({ vacancyCount: 0 });
  });
});
