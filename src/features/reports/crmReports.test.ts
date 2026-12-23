import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { today } from '@/lib/dates';
import { createTestDb } from '@/test/db';
import { addInteraction, addOffer, changeEmployerStatus } from '../employers/crm';
import { createEmployer } from '../employers/service';
import { createUser } from '../settings/service';
import { createVacancy } from '../vacancies/service';
import { conversion, recruitingReport, salesReport } from './crmReports';

let db: Db;
let sales: number;
let recruiter: number;
beforeEach(async () => {
  db = await createTestDb();
  sales = (await createUser(db, { login: 'sales', name: 'Sales', password: 'password1' })).id;
  recruiter = (await createUser(db, { login: 'rec', name: 'Rec', password: 'password1' })).id;
});

describe('salesReport', () => {
  it('counts calls, offers, deals and conversion per manager', async () => {
    const now = today();
    const a = await createEmployer(db, { name: 'A', salesUserId: sales });
    await addInteraction(db, { employerId: a.id, at: Date.now() - 60_000, type: 'call', result: 'ok' }, sales);
    await addOffer(db, { employerId: a.id, title: 'KP', sentOn: now }, null, sales);
    await changeEmployerStatus(db, { employerId: a.id, status: 'interested' }, sales);
    await changeEmployerStatus(db, { employerId: a.id, status: 'client' }, sales);
    const b = await createEmployer(db, { name: 'B', salesUserId: sales });
    await addInteraction(db, { employerId: b.id, at: Date.now() - 60_000, type: 'call', result: 'no answer' }, sales);
    await createVacancy(db, { employerId: a.id, title: 'Welder', headcount: 2, acceptedByUserId: sales, openedAt: now });

    const r = await salesReport(db, { from: now, to: now });
    const row = r.rows.find((x) => x.userId === sales)!;
    expect(row).toMatchObject({ newEmployers: 2, calls: 2, offers: 1, interested: 1, deals: 1, vacancies: 1, firstContacts: 2, converted: 1 });
    expect(conversion(row)).toBe(50);
    expect(r.totals.calls).toBe(2);
  });
});

describe('recruitingReport', () => {
  it('splits vacancies by recruiter and direction', async () => {
    const now = today();
    const e = await createEmployer(db, { name: 'E' });
    await createVacancy(db, { employerId: e.id, title: 'Cook', headcount: 3, direction: 'foreign', responsibleUserId: recruiter, openedAt: now });
    await createVacancy(db, { employerId: e.id, title: 'Driver', headcount: 1, direction: 'local', openedAt: now });

    const r = await recruitingReport(db, {});
    expect(r.byDirection.foreign).toMatchObject({ needed: 3, openVacancies: 1 });
    expect(r.byDirection.local).toMatchObject({ needed: 1, openVacancies: 1 });
    expect(r.rows.find((x) => x.userId === recruiter)).toMatchObject({ vacancies: 1, needed: 3 });
    expect(r.totals).toMatchObject({ vacancies: 2, needed: 4 });
  });

  it('counts a shared vacancy for each recruiter but once in the totals', async () => {
    const e = await createEmployer(db, { name: 'E' });
    await createVacancy(db, { employerId: e.id, title: 'Cook', headcount: 3, recruiterIds: [recruiter, sales], openedAt: today() });
    const r = await recruitingReport(db, {});
    expect(r.rows).toHaveLength(2);
    for (const row of r.rows) expect(row).toMatchObject({ vacancies: 1, needed: 3 });
    expect(r.totals).toMatchObject({ vacancies: 1, needed: 3 });
  });
});
