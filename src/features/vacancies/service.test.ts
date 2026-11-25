import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { placements } from '@/db/schema';
import { AppError } from '@/lib/action';
import { createTestDb } from '@/test/db';
import { createCandidate } from '../candidates/service';
import { createEmployer } from '../employers/service';
import { createUser } from '../settings/service';
import { createVacancy, deleteVacancy, getVacancy, listVacancies, updateVacancy } from './service';

let db: Db;
let employerId: number;
beforeEach(async () => {
  db = await createTestDb();
  employerId = (await createEmployer(db, { name: 'Агро Плюс' })).id;
});

describe('createVacancy / getVacancy', () => {
  it('applies defaults and stores an empty salary as null', async () => {
    const v = await createVacancy(db, { employerId, title: ' Водитель ', location: '' });
    expect(await getVacancy(db, v.id)).toMatchObject({
      title: 'Водитель',
      location: null,
      headcount: 1,
      salaryMinor: null,
      salaryCurrency: 'MDL',
      defaultCommissionBps: null,
      status: 'open',
    });
  });

  it('stores money and commission', async () => {
    const v = await createVacancy(db, {
      employerId,
      title: 'Cook',
      headcount: 3,
      salaryMinor: 120050,
      salaryCurrency: 'EUR',
      defaultCommissionBps: 1250,
    });
    expect(v).toMatchObject({ headcount: 3, salaryMinor: 120050, salaryCurrency: 'EUR', defaultCommissionBps: 1250 });
  });

  it('refuses an unknown employer', async () => {
    await expect(createVacancy(db, { employerId: 999, title: 'x' })).rejects.toThrow(
      new AppError('vacancies.errors.employerNotFound', 'employerId'),
    );
  });
});

describe('updateVacancy', () => {
  it('changes fields and status', async () => {
    const { id } = await createVacancy(db, { employerId, title: 'A' });
    await updateVacancy(db, id, { employerId, title: 'B', status: 'closed' });
    expect(await getVacancy(db, id)).toMatchObject({ title: 'B', status: 'closed' });
  });

  it('refuses moving a vacancy with placements to another employer', async () => {
    const user = await createUser(db, { login: 'anna', name: 'Anna', password: 'password1' });
    const candidate = await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, user.id);
    const other = (await createEmployer(db, { name: 'Build SRL' })).id;
    const { id } = await createVacancy(db, { employerId, title: 'A' });
    await db.insert(placements).values({
      candidateId: candidate.id,
      vacancyId: id,
      salaryMinor: 100000,
      currency: 'MDL',
      commissionBps: 1000,
      agreedAt: '2026-01-10',
    });
    await expect(updateVacancy(db, id, { employerId: other, title: 'A' })).rejects.toThrow(
      new AppError('vacancies.errors.employerLocked', 'employerId'),
    );
    await updateVacancy(db, id, { employerId, title: 'Renamed' });
    expect(await getVacancy(db, id)).toMatchObject({ employerId, title: 'Renamed' });
  });

  it('refuses an unknown vacancy', async () => {
    await expect(updateVacancy(db, 999, { employerId, title: 'x' })).rejects.toThrow(
      new AppError('vacancies.errors.notFound'),
    );
  });
});

describe('listVacancies', () => {
  it('status open does not return closed vacancies', async () => {
    await createVacancy(db, { employerId, title: 'Open one' });
    await createVacancy(db, { employerId, title: 'Closed one', status: 'closed' });
    expect((await listVacancies(db, { status: 'open' })).map((v) => v.title)).toEqual(['Open one']);
    expect(await listVacancies(db)).toHaveLength(2);
  });

  it('filters by employer and searches Cyrillic case-insensitively', async () => {
    const other = (await createEmployer(db, { name: 'Build SRL' })).id;
    await createVacancy(db, { employerId, title: 'Водитель', location: 'Бельцы' });
    await createVacancy(db, { employerId: other, title: 'Каменщик' });
    expect((await listVacancies(db, { employerId: other })).map((v) => v.title)).toEqual(['Каменщик']);
    expect((await listVacancies(db, { q: 'ВОДИТЕЛЬ' })).map((v) => v.title)).toEqual(['Водитель']);
    expect((await listVacancies(db, { q: 'бельцы' })).map((v) => v.title)).toEqual(['Водитель']);
    expect((await listVacancies(db, { q: 'агро' })).map((v) => v.employerName)).toEqual(['Агро Плюс']);
  });
});

describe('deleteVacancy', () => {
  it('deletes a vacancy without placements', async () => {
    const { id } = await createVacancy(db, { employerId, title: 'A' });
    await deleteVacancy(db, id);
    expect(await getVacancy(db, id)).toBeNull();
  });

  it('refuses while a placement exists', async () => {
    const user = await createUser(db, { login: 'anna', name: 'Anna', password: 'password1' });
    const candidate = await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, user.id);
    const { id } = await createVacancy(db, { employerId, title: 'A' });
    await db.insert(placements).values({
      candidateId: candidate.id,
      vacancyId: id,
      salaryMinor: 100000,
      currency: 'MDL',
      commissionBps: 1000,
      agreedAt: '2026-01-10',
    });
    await expect(deleteVacancy(db, id)).rejects.toThrow(new AppError('vacancies.errors.hasPlacements'));
    expect(await getVacancy(db, id)).not.toBeNull();
  });

  it('refuses an unknown vacancy', async () => {
    await expect(deleteVacancy(db, 999)).rejects.toThrow(new AppError('vacancies.errors.notFound'));
  });
});

describe('salary bound', () => {
  it('refuses a salary above 10 000 000,00', async () => {
    await expect(createVacancy(db, { employerId, title: 'X', salaryMinor: 1_000_000_001 })).rejects.toThrow(
      new AppError('common.errors.amountTooLarge', 'salary'),
    );
    const v = await createVacancy(db, { employerId, title: 'X', salaryMinor: 1_000_000_000 });
    await expect(updateVacancy(db, v.id, { employerId, title: 'X', salaryMinor: 1_000_000_001 })).rejects.toThrow(
      new AppError('common.errors.amountTooLarge', 'salary'),
    );
  });
});
