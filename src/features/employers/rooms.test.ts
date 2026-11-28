import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { createVacancy, getVacancy } from '@/features/vacancies/service';
import { addTestRoom, createBaseTestDb } from '@/test/db';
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

let a: Db;
let b: Db;
let employerId: number;
let vacancyId: number;

beforeEach(async () => {
  const base = await createBaseTestDb();
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
  employerId = (await createEmployer(a, { name: 'Kaufland' })).id;
  vacancyId = (await createVacancy(a, { employerId, title: 'Picker' })).id;
});

describe('employers of another room', () => {
  it('are not listed, counted or found', async () => {
    expect(await listEmployers(b)).toEqual([]);
    expect(await listEmployers(b, { q: 'kauf' })).toEqual([]);
    const page = await listEmployersPage(b, { includeArchived: true });
    expect(page.rows).toEqual([]);
    expect(page.total).toBe(0);
    expect(page.hidden).toBe(0);
    expect(await listEmployerOptions(b, employerId, true)).toEqual([]);
    expect(await getEmployer(b, employerId)).toBeNull();
  });

  it('do not count vacancies of another room', async () => {
    const own = await createEmployer(b, { name: 'Own' });
    // Same id in both rooms is impossible, but a vacancy of A must not join to B's employer either.
    expect((await listEmployers(b)).map((e) => [e.id, e.vacancyCount])).toEqual([[own.id, 0]]);
    expect((await listEmployers(a)).map((e) => e.vacancyCount)).toEqual([1]);
  });

  it('cannot be changed, archived, unarchived or deleted', async () => {
    const before = await getEmployer(a, employerId);
    const notFound = { key: 'employers.errors.notFound' };
    await expect(updateEmployer(b, employerId, { name: 'Hacked' })).rejects.toMatchObject(notFound);
    await expect(archiveEmployer(b, employerId)).rejects.toMatchObject(notFound);
    await expect(deleteEmployer(b, employerId)).rejects.toMatchObject(notFound);
    expect(await getEmployer(a, employerId)).toEqual(before);
    expect((await getVacancy(a, vacancyId))?.status).toBe('open');

    await archiveEmployer(a, employerId);
    const archived = await getEmployer(a, employerId);
    await expect(unarchiveEmployer(b, employerId)).rejects.toMatchObject(notFound);
    expect(await getEmployer(a, employerId)).toEqual(archived);
  });

  it('archiving in one room leaves the vacancies of the other room open', async () => {
    const own = await createEmployer(b, { name: 'Own' });
    const ownVacancy = await createVacancy(b, { employerId: own.id, title: 'Driver' });
    await archiveEmployer(a, employerId);
    expect((await getVacancy(b, ownVacancy.id))?.status).toBe('open');
    expect((await getVacancy(a, vacancyId))?.status).toBe('closed');
  });

  it('an employer without vacancies in its room can be deleted there', async () => {
    const own = await createEmployer(b, { name: 'Own' });
    await deleteEmployer(b, own.id);
    expect(await getEmployer(b, own.id)).toBeNull();
    expect(await getEmployer(a, employerId)).not.toBeNull();
  });
});
