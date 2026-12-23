import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { placements } from '@/db/schema';
import { AppError } from '@/lib/action';
import { createTestDb } from '@/test/db';
import { createCandidate } from '../candidates/service';
import { archiveEmployer, createEmployer } from '../employers/service';
import { createUser } from '../settings/service';
import { listVacancyHistory } from './pipeline';
import { createVacancySchema } from './schema';
import {
  createVacancy,
  deleteVacancy,
  getVacancy,
  listVacancies,
  listVacanciesPage,
  listVacancyOptions,
  updateVacancy,
} from './service';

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
      status: 'new',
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
      roomId: db.roomId,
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
    expect((await listVacancies(db, { status: 'new' })).map((v) => v.title)).toEqual(['Open one']);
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
      roomId: db.roomId,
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

describe('vacancies of archived employers', () => {
  let archived: number;
  let openId: number;
  let oldId: number;
  beforeEach(async () => {
    openId = (await createVacancy(db, { employerId, title: 'Open one' })).id;
    archived = (await createEmployer(db, { name: 'Old SRL' })).id;
    oldId = (await createVacancy(db, { employerId: archived, title: 'Old one' })).id;
    await archiveEmployer(db, archived);
  });

  it('the list hides them by default and counts them; the switch shows them', async () => {
    const page = await listVacanciesPage(db, {});
    expect(page.rows.map((v) => v.id)).toEqual([openId]);
    expect(page.hidden).toBe(1);
    const all = await listVacanciesPage(db, { includeArchived: true });
    expect(all.rows.map((v) => [v.id, v.employerArchived])).toEqual([
      [oldId, true],
      [openId, false],
    ]);
    expect(all.hidden).toBe(0);
  });

  it('the placement form is offered open vacancies of non-archived employers only', async () => {
    const other = (await createEmployer(db, { name: 'Other' })).id;
    const otherOpen = (await createVacancy(db, { employerId: other, title: 'Other open' })).id;
    await createVacancy(db, { employerId: other, title: 'Other closed', status: 'closed' });
    expect((await listVacancyOptions(db)).map((v) => v.id).sort((a, b) => a - b)).toEqual([openId, otherOpen]);
  });

  it('refuses a new vacancy, a reopen or a move to an archived employer; other edits of an old vacancy stay possible', async () => {
    await expect(createVacancy(db, { employerId: archived, title: 'New' })).rejects.toThrow(
      new AppError('vacancies.errors.employerArchived', 'employerId'),
    );
    await expect(updateVacancy(db, openId, { employerId: archived, title: 'Open one' })).rejects.toThrow(
      new AppError('vacancies.errors.employerArchived', 'employerId'),
    );
    await expect(updateVacancy(db, oldId, { employerId: archived, title: 'Old one', status: 'in_progress' })).rejects.toThrow(
      new AppError('vacancies.errors.employerArchived', 'employerId'),
    );
    const edited = await updateVacancy(db, oldId, { employerId: archived, title: 'Old one (2025)', status: 'closed' });
    expect(edited.title).toBe('Old one (2025)');
  });
});

describe('listVacanciesPage pages', () => {
  it('returns the requested slice and the total', async () => {
    for (let i = 0; i < 120; i++) await createVacancy(db, { employerId, title: `V${i}` });
    const first = await listVacanciesPage(db, { page: 1 });
    expect(first).toMatchObject({ total: 120, page: 1, pageCount: 3 });
    expect(first.rows[0].title).toBe('V119');
    const second = await listVacanciesPage(db, { page: 2 });
    expect(second.rows.map((v) => v.title)).toEqual(Array.from({ length: 50 }, (_, i) => `V${69 - i}`));
    expect((await listVacanciesPage(db, { page: 3 })).rows).toHaveLength(20);
  });
});

describe('responsible people', () => {
  it('requires both people for a new vacancy', () => {
    const result = createVacancySchema.safeParse({ employerId: String(employerId), title: 'Cook', acceptedByUserId: '', recruiterIds: '' });
    const messages = result.error?.issues.filter((i) => ['acceptedByUserId', 'recruiterIds'].includes(String(i.path[0]))).map((i) => [i.path[0], i.message]);
    expect(messages).toEqual(
      expect.arrayContaining([
        ['acceptedByUserId', 'common.errors.required'],
        ['recruiterIds', 'common.errors.required'],
      ]),
    );
  });

  it('filters by who took it, and keeps both people when the vacancy changes', async () => {
    const seller = (await createUser(db, { login: 'seller', name: 'Seller', password: 'password1', isSales: true })).id;
    const recruiter = (await createUser(db, { login: 'rec', name: 'Rec', password: 'password1', isRecruiter: true })).id;
    const v = await createVacancy(db, { employerId, title: 'Cook', acceptedByUserId: seller, responsibleUserId: recruiter });
    await createVacancy(db, { employerId, title: 'Old' });
    expect((await listVacancies(db, { acceptedBy: seller })).map((x) => x.title)).toEqual(['Cook']);

    await expect(updateVacancy(db, v.id, { employerId, title: 'Cook', acceptedByUserId: seller, responsibleUserId: null })).rejects.toThrow(
      new AppError('common.errors.required', 'recruiterIds'),
    );
    await updateVacancy(db, v.id, { employerId, title: 'Cook', status: 'in_progress', acceptedByUserId: seller, responsibleUserId: recruiter });
    expect(await getVacancy(db, v.id)).toMatchObject({ status: 'in_progress', acceptedByUserId: seller, responsibleUserId: recruiter });
  });

  it('keeps several recruiters, filters by any of them and writes the change to the history', async () => {
    const [a, b, c] = await Promise.all(
      ['a', 'b', 'c'].map(async (login) => (await createUser(db, { login, name: login.toUpperCase(), password: 'password1', isRecruiter: true })).id),
    );
    const v = await createVacancy(db, { employerId, title: 'Cook', recruiterIds: [a, b, b] });
    expect(await getVacancy(db, v.id)).toMatchObject({ responsibleUserId: a, recruiterIds: [a, b] });
    for (const userId of [a, b]) expect(await listVacancies(db, { userId })).toMatchObject([{ id: v.id, responsibleName: 'A, B' }]);
    expect(await listVacancies(db, { userId: c })).toEqual([]);

    // The first one is taken off: the next takes the place, a new one joins.
    await updateVacancy(db, v.id, { employerId, title: 'Cook', recruiterIds: [c, b] });
    expect(await getVacancy(db, v.id)).toMatchObject({ responsibleUserId: b, recruiterIds: [b, c] });
    const history = await listVacancyHistory(db, v.id);
    expect(history.map((h) => h.data)).toContainEqual({ field: 'recruiters', from: [a, b], to: [b, c] });
    const entries = history.length;
    await updateVacancy(db, v.id, { employerId, title: 'Cook', recruiterIds: [c, b] });
    expect(await listVacancyHistory(db, v.id)).toHaveLength(entries);

    await deleteVacancy(db, v.id);
    expect(await getVacancy(db, v.id)).toBeNull();
  });
});
