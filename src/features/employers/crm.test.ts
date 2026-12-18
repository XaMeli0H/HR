import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { AppError } from '@/lib/action';
import { today } from '@/lib/dates';
import { createTestDb } from '@/test/db';
import { createCandidate } from '../candidates/service';
import { createUser } from '../settings/service';
import { addVacancyCandidate, updateVacancyCandidate } from '../vacancies/pipeline';
import { createVacancy } from '../vacancies/service';
import {
  addInteraction,
  addOffer,
  changeEmployerStatus,
  deleteInteraction,
  directionSummary,
  listInteractions,
  listOffers,
  updateOfferReaction,
} from './crm';
import { createEmployer, getEmployer } from './service';

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

let db: Db;
let userId: number;
let employerId: number;
beforeEach(async () => {
  db = await createTestDb();
  userId = (await createUser(db, { login: 'sales', name: 'Sales', password: 'password1' })).id;
  employerId = (await createEmployer(db, { name: 'Агро', salesUserId: userId })).id;
});

async function expectAppError(promise: Promise<unknown>, key: string) {
  await expect(promise).rejects.toSatisfy((e) => e instanceof AppError && e.key === key);
}

describe('status', () => {
  it('a new employer starts as new', async () => {
    expect((await getEmployer(db, employerId))?.status).toBe('new');
  });

  it('callback needs a date; refused needs a reason', async () => {
    await expectAppError(changeEmployerStatus(db, { employerId, status: 'callback' }), 'employers.errors.nextContactRequired');
    await expectAppError(changeEmployerStatus(db, { employerId, status: 'refused' }), 'employers.errors.refusalReasonRequired');
    await expectAppError(
      changeEmployerStatus(db, { employerId, status: 'refused', refusalReason: 'other' }),
      'employers.errors.refusalCommentRequired',
    );
  });

  it('writes every change to the history and keeps the reason only while refused', async () => {
    const next = addDays(today(), 20);
    await changeEmployerStatus(db, { employerId, status: 'callback', nextContactOn: next }, userId);
    expect(await getEmployer(db, employerId)).toMatchObject({ status: 'callback', nextContactOn: next });
    await changeEmployerStatus(db, { employerId, status: 'refused', refusalReason: 'own_hr' }, userId);
    expect(await getEmployer(db, employerId)).toMatchObject({ status: 'refused', refusalReason: 'own_hr', nextContactOn: null });
    await changeEmployerStatus(db, { employerId, status: 'interested' }, userId);
    expect(await getEmployer(db, employerId)).toMatchObject({ status: 'interested', refusalReason: null });
    const history = await listInteractions(db, employerId);
    expect(history.map((h) => [h.type, h.result])).toEqual([
      ['status', 'interested'],
      ['status', 'refused'],
      ['status', 'callback'],
    ]);
    expect(history[0].userName).toBe('Sales');
  });
});

describe('history', () => {
  it('the first contact sets the date, moves new to first_contact and plans the next contact', async () => {
    const next = addDays(today(), 3);
    await addInteraction(db, { employerId, at: Date.now() - 1000, type: 'call', result: 'Предложил сотрудничество', nextContactOn: next }, userId);
    const employer = await getEmployer(db, employerId);
    expect(employer).toMatchObject({ status: 'first_contact', firstContactOn: today(), nextContactOn: next });
    const types = (await listInteractions(db, employerId)).map((h) => h.type).sort();
    expect(types).toEqual(['call', 'status']);
  });

  it('an older entry written later does not change the next contact', async () => {
    const next = addDays(today(), 3);
    await addInteraction(db, { employerId, at: Date.now() - 1000, type: 'call', result: 'Звонок', nextContactOn: next });
    await addInteraction(db, { employerId, at: Date.now() - 10 * 86_400_000, type: 'message', result: 'Старое письмо' });
    expect((await getEmployer(db, employerId))?.nextContactOn).toBe(next);
  });

  it('refuses an empty result and a future time; status entries cannot be deleted', async () => {
    await expectAppError(addInteraction(db, { employerId, at: Date.now(), type: 'call', result: ' ' }), 'employers.errors.resultRequired');
    await expectAppError(
      addInteraction(db, { employerId, at: Date.now() + 86_400_000, type: 'call', result: 'x' }),
      'employers.errors.atFuture',
    );
    await changeEmployerStatus(db, { employerId, status: 'interested' });
    const [entry] = await listInteractions(db, employerId);
    await expectAppError(deleteInteraction(db, entry.id), 'employers.errors.entryNotFound');
  });
});

describe('offers', () => {
  it('an offer goes to the history and moves the status; acceptance makes a client', async () => {
    const offer = await addOffer(db, { employerId, title: 'КП: иностранные сотрудники', direction: 'foreign', sentOn: today() }, null, userId);
    expect((await getEmployer(db, employerId))?.status).toBe('offer_sent');
    await updateOfferReaction(db, { id: offer.id, reaction: 'considering' }, userId);
    expect((await getEmployer(db, employerId))?.status).toBe('awaiting');
    await updateOfferReaction(db, { id: offer.id, reaction: 'accepted', agreedTerms: 'Комиссия 10 %' }, userId);
    expect((await getEmployer(db, employerId))?.status).toBe('client');
    const [saved] = await listOffers(db, employerId);
    expect(saved).toMatchObject({ reaction: 'accepted', agreedTerms: 'Комиссия 10 %', userName: 'Sales' });
    const offerEntry = (await listInteractions(db, employerId)).find((h) => h.type === 'offer');
    expect(offerEntry).toBeDefined();
    // The automatic entry stays as long as the offer does.
    await expectAppError(deleteInteraction(db, offerEntry!.id), 'employers.errors.entryNotFound');
  });

  it('refuses a future date and an empty title', async () => {
    await expectAppError(addOffer(db, { employerId, title: 'x', sentOn: addDays(today(), 2) }, null), 'employers.errors.dateFuture');
    await expectAppError(addOffer(db, { employerId, title: ' ', sentOn: today() }, null), 'employers.errors.offerTitleRequired');
  });
});

describe('directionSummary', () => {
  it('counts vacancies and candidates separately for local and foreign', async () => {
    const local = await createVacancy(db, { employerId, title: 'Грузчик', headcount: 3, direction: 'local' });
    await createVacancy(db, { employerId, title: 'Сварщик', headcount: 5, direction: 'foreign' });
    const candidate = await createCandidate(db, { firstName: 'Ion', lastName: 'Rusu', country: 'MD' }, userId);
    const pair = await addVacancyCandidate(db, local.id, candidate.id);
    await updateVacancyCandidate(db, pair.id, { stage: 'approved' });
    const summary = await directionSummary(db, { employerId });
    expect(summary.local).toMatchObject({ needed: 3, openVacancies: 1, found: 1, presented: 1, agreed: 1, hired: 0 });
    expect(summary.foreign).toMatchObject({ needed: 5, openVacancies: 1, found: 0 });
  });
});
