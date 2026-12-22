import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { employers as employersTable, vacancyCandidates } from '@/db/schema';
import { createCandidate, listCandidates } from '@/features/candidates/service';
import { createDeadline } from '@/features/deadlines/service';
import { addInteraction, addOffer, changeEmployerStatus } from '@/features/employers/crm';
import { createEmployer, listEmployers } from '@/features/employers/service';
import { createUser } from '@/features/settings/service';
import { addVacancyCandidate, updateVacancyCandidate } from '@/features/vacancies/pipeline';
import { createVacancy, listVacancies } from '@/features/vacancies/service';
import { today as todayOf } from '@/lib/dates';
import { createTestDb } from '@/test/db';
import { loadPanel, type PanelOptions } from './panel';
import { addDays, candidateDirection, periodRange } from './rules';

let db: Db;
let boss: number;
let other: number;
let today: string;

beforeEach(async () => {
  db = await createTestDb();
  boss = (await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' })).id;
  other = (await createUser(db, { login: 'ann', name: 'Ann', password: 'password1' })).id;
  today = todayOf();
});

const panel = (extra: Partial<PanelOptions> = {}) =>
  loadPanel(db, { today, now: Date.now(), period: 'week', staleDays: 14, ...extra });

describe('rules', () => {
  it('shifts days and builds period ranges', () => {
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(periodRange('today', '2026-12-18')).toEqual({ from: '2026-12-18', to: '2026-12-18' });
    expect(periodRange('week', '2026-12-18')).toEqual({ from: '2026-12-12', to: '2026-12-18' });
    expect(periodRange('month', '2026-12-18')).toEqual({ from: '2026-11-19', to: '2026-12-18' });
    expect(candidateDirection('md')).toBe('local');
    expect(candidateDirection('NP')).toBe('foreign');
  });
});

describe('loadPanel tasks', () => {
  it('collects calls with time, offers to send and overdue deadlines; «mine» hides other managers', async () => {
    const a = await createEmployer(db, { name: 'Alpha', salesUserId: boss, contactPhone: '+373 1' });
    const b = await createEmployer(db, { name: 'Beta', salesUserId: other });
    const c = await createEmployer(db, { name: 'Gamma', salesUserId: boss });
    await changeEmployerStatus(db, { employerId: a.id, status: 'callback', nextContactOn: today, nextContactTime: '10:30' }, boss);
    await changeEmployerStatus(db, { employerId: b.id, status: 'callback', nextContactOn: today }, other);
    await changeEmployerStatus(db, { employerId: c.id, status: 'first_contact' }, boss);
    await createDeadline(db, { title: 'Papers', dueDate: addDays(today, -2), dueTime: '09:00', assignedUserId: boss }, boss);
    await createDeadline(db, { title: 'Later', dueDate: addDays(today, 5), assignedUserId: boss }, boss);

    const mine = await panel({ userId: boss });
    const kinds = mine.tasks.map((t) => `${t.kind}:${t.title}`);
    expect(kinds).toContain('call:Alpha');
    expect(kinds).toContain('offer:Gamma');
    expect(kinds).toContain('deadline:Papers');
    expect(kinds).not.toContain('call:Beta');
    expect(kinds).not.toContain('deadline:Later');
    const call = mine.tasks.find((t) => t.title === 'Alpha')!;
    expect(call).toMatchObject({ time: '10:30', date: today, responsibleName: 'Boss', href: `/employers/${a.id}`, overdue: false });
    // Overdue first.
    expect(mine.tasks[0]).toMatchObject({ title: 'Papers', overdue: true, time: '09:00' });

    const all = await panel();
    expect(all.tasks.map((t) => t.title)).toContain('Beta');
  });

  it('asks for employer feedback when a sent candidate waits longer than 3 days', async () => {
    const e = await createEmployer(db, { name: 'Shop' });
    const v = await createVacancy(db, { employerId: e.id, title: 'Seller', direction: 'local', responsibleUserId: boss, status: 'in_progress' }, boss);
    const cand = await createCandidate(db, { firstName: 'Ion', lastName: 'Rusu', country: 'MD' }, boss);
    const link = await addVacancyCandidate(db, v.id, cand.id, boss);
    await updateVacancyCandidate(db, link.id, { stage: 'sent_to_client' }, boss);
    expect((await panel()).tasks.some((t) => t.kind === 'feedback')).toBe(false);
    await db
      .update(vacancyCandidates)
      .set({ updatedAt: Date.now() - 5 * 86_400_000 })
      .where(and(eq(vacancyCandidates.id, link.id), eq(vacancyCandidates.roomId, db.roomId)));
    const task = (await panel()).tasks.find((t) => t.kind === 'feedback');
    expect(task).toMatchObject({ title: 'Seller', detail: 'Ion Rusu', href: `/vacancies/${v.id}` });
  });
});

describe('loadPanel counts', () => {
  it('counts sales, recruiting and control by direction, and matches the lists behind the numbers', async () => {
    const local = await createEmployer(db, { name: 'Local', interest: 'local', salesUserId: boss });
    const foreign = await createEmployer(db, { name: 'Foreign', interest: 'foreign', salesUserId: boss });
    await addInteraction(db, { employerId: local.id, at: Date.now(), type: 'call', result: 'ok' }, boss);
    await addOffer(db, { employerId: foreign.id, title: 'Offer', sentOn: addDays(today, -10) }, null, boss);
    await createVacancy(db, { employerId: local.id, title: 'Cook', direction: 'local', urgent: true, acceptedByUserId: boss }, boss);
    await createVacancy(db, { employerId: foreign.id, title: 'Welder', direction: 'foreign', responsibleUserId: other, status: 'in_progress' }, boss);
    await createCandidate(db, { firstName: 'A', lastName: 'Md', country: 'MD' }, boss);
    await createCandidate(db, { firstName: 'B', lastName: 'Np', country: 'NP' }, boss);

    const all = await panel();
    expect(all.sales).toMatchObject({ contacted: 1, offersSent: 0, waiting: 1, vacanciesReceived: 2 });
    expect(all.recruiting).toMatchObject({ newVacancies: 2, notHanded: 1, noResponsible: 1, inProgress: 1, urgent: 1 });
    expect(all.recruiting.stages.search).toBe(2);
    expect(all.control.waitingAfterOffer).toBe(1);

    const loc = await panel({ direction: 'local' });
    expect(loc.sales).toMatchObject({ contacted: 1, waiting: 0, vacanciesReceived: 1 });
    expect(loc.recruiting).toMatchObject({ urgent: 1, inProgress: 0 });
    expect(loc.recruiting.stages.search).toBe(1);

    // The lists behind the numbers.
    expect((await listEmployers(db, { show: 'late', today })).map((e) => e.name)).toEqual(['Foreign']);
    expect((await listEmployers(db, { show: 'waiting', today })).map((e) => e.name)).toEqual(['Foreign']);
    expect((await listVacancies(db, { urgent: true })).map((v) => v.title)).toEqual(['Cook']);
    expect((await listVacancies(db, { from: today, to: today })).length).toBe(2);
    expect((await listVacancies(db, { from: addDays(today, 1) })).length).toBe(0);
    expect((await listCandidates(db, { direction: 'local' })).map((c) => c.lastName)).toEqual(['Md']);
    expect((await listCandidates(db, { direction: 'foreign' })).map((c) => c.lastName)).toEqual(['Np']);
  });

  it('counts the «call» reminder the same as the employers list', async () => {
    const e = await createEmployer(db, { name: 'Due' });
    await changeEmployerStatus(db, { employerId: e.id, status: 'callback', nextContactOn: today }, boss);
    const r = await createEmployer(db, { name: 'Refused' });
    await db.update(employersTable).set({ nextContactOn: today, status: 'refused' }).where(and(eq(employersTable.id, r.id), eq(employersTable.roomId, db.roomId)));
    expect((await panel()).control.callClients).toBe(1);
    expect((await listEmployers(db, { show: 'call', today })).map((x) => x.name)).toEqual(['Due']);
  });
});

describe('loadPanel team and activity', () => {
  it('credits calls, offers, vacancies and hires to the person and lists recent actions', async () => {
    const e = await createEmployer(db, { name: 'Client', salesUserId: other });
    await addInteraction(db, { employerId: e.id, at: Date.now(), type: 'call', result: 'talked' }, other);
    await addOffer(db, { employerId: e.id, title: 'KP', sentOn: today }, null, other);
    const v = await createVacancy(db, { employerId: e.id, title: 'Driver', direction: 'foreign', acceptedByUserId: other }, other);
    const cand = await createCandidate(db, { firstName: 'Ram', lastName: 'Thapa', country: 'NP' }, boss);
    const link = await addVacancyCandidate(db, v.id, cand.id, boss);
    await updateVacancyCandidate(db, link.id, { stage: 'approved' }, boss);
    await updateVacancyCandidate(db, link.id, { stage: 'hired' }, boss);

    const p = await panel();
    const ann = p.team.find((r) => r.name === 'Ann')!;
    expect(ann).toMatchObject({ calls: 1, offers: 1, vacancies: 1 });
    expect(p.team.find((r) => r.name === 'Boss')!.hired).toBe(1);

    const kinds = p.activity.map((a) => a.kind);
    for (const k of ['employer_added', 'call', 'offer', 'vacancy_received', 'candidate_added', 'candidate_approved', 'candidate_hired'] as const) {
      expect(kinds).toContain(k);
    }
    expect(p.activity.find((a) => a.kind === 'candidate_hired')).toMatchObject({ title: 'Ram Thapa', detail: 'Driver', userName: 'Boss' });
    // Work in charge right now is counted for the responsible recruiter.
    expect(ann).toMatchObject({ openVacancies: 0, activeCandidates: 0 });
    // Newest first.
    expect([...p.activity].sort((a, b) => b.at - a.at)).toEqual(p.activity);

    // Handing the vacancy to a recruiter shows up too.
    const { updateVacancy } = await import('@/features/vacancies/service');
    await updateVacancy(db, v.id, { employerId: e.id, title: 'Driver', direction: 'foreign', acceptedByUserId: other, responsibleUserId: boss }, other);
    const handed = (await panel()).activity.find((a) => a.kind === 'vacancy_handed');
    expect(handed).toMatchObject({ title: 'Driver', detail: 'Boss', userName: 'Ann' });

    // A vacancy created with its recruiter counts as handed at once.
    await createVacancy(db, { employerId: e.id, title: 'Cook', direction: 'local', acceptedByUserId: boss, responsibleUserId: other }, boss);
    await createCandidate(db, { firstName: 'C', lastName: 'D', country: 'MD', responsibleUserId: other }, boss);
    const after = await panel();
    expect(after.activity.find((a) => a.kind === 'vacancy_handed' && a.title === 'Cook')).toMatchObject({ detail: 'Ann' });
    expect(after.team.find((r) => r.name === 'Ann')).toMatchObject({ openVacancies: 1, activeCandidates: 1 });
  });
});
