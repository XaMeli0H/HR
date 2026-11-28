import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { createEmployer } from '@/features/employers/service';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import {
  createVacancy,
  deleteVacancy,
  getVacancy,
  listVacancies,
  listVacanciesPage,
  listVacancyOptions,
  updateVacancy,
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

describe('vacancies of another room', () => {
  it('are not listed, counted or found', async () => {
    expect(await listVacancies(b)).toEqual([]);
    expect(await listVacancies(b, { employerId })).toEqual([]);
    expect(await listVacancies(b, { q: 'pick' })).toEqual([]);
    const page = await listVacanciesPage(b, { includeArchived: true });
    expect(page.rows).toEqual([]);
    expect(page.total).toBe(0);
    expect(page.hidden).toBe(0);
    expect(await listVacancyOptions(b)).toEqual([]);
    expect(await getVacancy(b, vacancyId)).toBeNull();
  });

  it('cannot be created at an employer of another room', async () => {
    await expect(createVacancy(b, { employerId, title: 'X' })).rejects.toMatchObject({
      key: 'vacancies.errors.employerNotFound',
    });
    expect(await listVacancies(a)).toHaveLength(1);
    expect(await listVacancies(b)).toEqual([]);
  });

  it('cannot be changed or deleted', async () => {
    const before = await getVacancy(a, vacancyId);
    const own = await createEmployer(b, { name: 'Own' });
    await expect(updateVacancy(b, vacancyId, { employerId: own.id, title: 'Hacked' })).rejects.toMatchObject({
      key: 'vacancies.errors.notFound',
    });
    await expect(updateVacancy(b, vacancyId, { employerId, title: 'Hacked' })).rejects.toMatchObject({
      key: 'vacancies.errors.employerNotFound',
    });
    await expect(deleteVacancy(b, vacancyId)).rejects.toMatchObject({ key: 'vacancies.errors.notFound' });
    expect(await getVacancy(a, vacancyId)).toEqual(before);
  });

  it('a vacancy cannot be moved to an employer of another room', async () => {
    const own = await createEmployer(b, { name: 'Own' });
    await expect(updateVacancy(a, vacancyId, { employerId: own.id, title: 'Picker' })).rejects.toMatchObject({
      key: 'vacancies.errors.employerNotFound',
    });
    expect((await getVacancy(a, vacancyId))?.employerId).toBe(employerId);
  });
});
