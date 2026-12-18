import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { today } from '@/lib/dates';
import { createTestDb } from '@/test/db';
import { createUser } from '../settings/service';
import { createVacancy } from '../vacancies/service';
import { addInteraction, addOffer, changeEmployerStatus } from './crm';
import { createEmployer } from './service';
import { salesTasks } from './tasks';

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

let db: Db;
let me: number;
let other: number;
beforeEach(async () => {
  db = await createTestDb();
  me = (await createUser(db, { login: 'me', name: 'Me', password: 'password1' })).id;
  other = (await createUser(db, { login: 'other', name: 'Other', password: 'password1' })).id;
});

describe('salesTasks', () => {
  it('sorts employers into the manager to-do groups', async () => {
    const now = today();
    const due = await createEmployer(db, { name: 'Due', salesUserId: me });
    await changeEmployerStatus(db, { employerId: due.id, status: 'interested', nextContactOn: now }, me);
    const contacted = await createEmployer(db, { name: 'Contacted', salesUserId: me });
    await addInteraction(db, { employerId: contacted.id, at: Date.now() - 60_000, type: 'call', result: 'ok' }, me);
    const offered = await createEmployer(db, { name: 'Offered', salesUserId: me });
    await addOffer(db, { employerId: offered.id, title: 'KP', sentOn: now }, null, me);
    const later = await createEmployer(db, { name: 'Later', salesUserId: me });
    await changeEmployerStatus(db, { employerId: later.id, status: 'callback', nextContactOn: addDays(now, 7) }, me);
    const vacancy = await createVacancy(db, { employerId: offered.id, title: 'Welder', headcount: 1 });

    const tasks = await salesTasks(db, { today: now, userId: me });
    expect(tasks.contactToday.map((e) => e.name)).toEqual(['Due']);
    expect(tasks.sendOffer.map((e) => e.name)).toEqual(['Contacted']);
    expect(tasks.awaiting.map((e) => e.name)).toEqual(['Offered']);
    expect(tasks.callbackLater.map((e) => e.name)).toEqual(['Later']);
    expect(tasks.unassignedVacancies.map((v) => v.id)).toEqual([vacancy.id]);
  });

  it('shows only the manager own clients in "mine", everybody in "all"', async () => {
    const now = today();
    const theirs = await createEmployer(db, { name: 'Theirs', salesUserId: other });
    await changeEmployerStatus(db, { employerId: theirs.id, status: 'callback', nextContactOn: now }, other);
    expect((await salesTasks(db, { today: now, userId: me })).contactToday).toEqual([]);
    expect((await salesTasks(db, { today: now })).contactToday.map((e) => e.name)).toEqual(['Theirs']);
  });
});
