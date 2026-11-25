import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { AppError } from '@/lib/action';
import { createTestDb } from '@/test/db';
import { createVacancy } from '../vacancies/service';
import { createEmployer, deleteEmployer, getEmployer, listEmployers, updateEmployer } from './service';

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
