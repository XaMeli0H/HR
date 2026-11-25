import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { documents, expenses } from '@/db/schema';
import { AppError } from '@/lib/action';
import { createTestDb } from '@/test/db';
import { createUser } from '@/features/settings/service';
import {
  changeStage,
  createCandidate,
  deleteCandidate,
  getCandidate,
  listCandidates,
  listStageHistory,
  setStatus,
  updateCandidate,
} from './service';

let db: Db;
let userId: number;

beforeEach(async () => {
  db = await createTestDb();
  userId = (await createUser(db, { login: 'anna', name: 'Anna', password: 'password1' })).id;
});

const base = { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' };

describe('createCandidate', () => {
  it('starts a new candidate on the search stage with one history entry', async () => {
    const candidate = await createCandidate(db, base, userId);
    expect(candidate.stage).toBe('search');
    expect(candidate.status).toBe('active');

    const history = await listStageHistory(db, candidate.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ fromStage: null, toStage: 'search', userId, userName: 'Anna' });
  });

  it('stores empty optional fields as null', async () => {
    const candidate = await createCandidate(db, { ...base, phone: '  ', notes: '' }, userId);
    expect(candidate.phone).toBeNull();
    expect(candidate.notes).toBeNull();
  });
});

describe('updateCandidate', () => {
  it('changes fields but not the stage', async () => {
    const { id } = await createCandidate(db, base, userId);
    await updateCandidate(db, id, { ...base, firstName: 'Amit', phone: '+91 123' });
    expect(await getCandidate(db, id)).toMatchObject({ firstName: 'Amit', phone: '+91 123', stage: 'search' });
  });

  it('refuses an unknown candidate', async () => {
    await expect(updateCandidate(db, 999, base)).rejects.toThrow(new AppError('candidates.errors.notFound'));
  });
});

describe('changeStage', () => {
  it('refuses moving to the current stage', async () => {
    const { id } = await createCandidate(db, base, userId);
    await expect(changeStage(db, { candidateId: id, toStage: 'search' }, userId)).rejects.toThrow(
      new AppError('candidates.errors.sameStage'),
    );
  });

  it('moves in any direction and keeps the history in order', async () => {
    const { id } = await createCandidate(db, base, userId);
    await changeStage(db, { candidateId: id, toStage: 'selection' }, userId);
    await changeStage(db, { candidateId: id, toStage: 'visa_permit', comment: 'fast track' }, userId);
    await changeStage(db, { candidateId: id, toStage: 'selection', comment: '  ' }, userId);

    expect((await getCandidate(db, id))?.stage).toBe('selection');
    const history = await listStageHistory(db, id);
    expect(history.map((h) => [h.fromStage, h.toStage, h.comment])).toEqual([
      [null, 'search', null],
      ['search', 'selection', null],
      ['selection', 'visa_permit', 'fast track'],
      ['visa_permit', 'selection', null],
    ]);
  });

  it('refuses an unknown candidate', async () => {
    await expect(changeStage(db, { candidateId: 999, toStage: 'selection' }, userId)).rejects.toThrow(
      new AppError('candidates.errors.notFound'),
    );
  });
});

describe('listCandidates', () => {
  beforeEach(async () => {
    await createCandidate(db, { ...base, passportNumber: 'Z1234567' }, userId);
    await createCandidate(db, { firstName: 'Анвар', lastName: 'Каримов', country: 'UZ' }, userId);
    await createCandidate(db, { firstName: 'Nguyen', lastName: 'Van An', country: 'VN' }, userId);
  });

  const names = async (filter: Parameters<typeof listCandidates>[1]) =>
    (await listCandidates(db, filter)).map((c) => c.firstName);

  it('finds by first name, last name and passport number ignoring case', async () => {
    expect(await names({ q: 'ravi' })).toEqual(['Ravi']);
    expect(await names({ q: 'VAN AN' })).toEqual(['Nguyen']);
    expect(await names({ q: 'z123' })).toEqual(['Ravi']);
  });

  it('finds Cyrillic names ignoring case', async () => {
    expect(await names({ q: 'анвар' })).toEqual(['Анвар']);
    expect(await names({ q: 'КАРИМ' })).toEqual(['Анвар']);
  });

  it('filters by stage, status and country', async () => {
    const [ravi] = await listCandidates(db, { q: 'ravi' });
    await changeStage(db, { candidateId: ravi.id, toStage: 'selection' }, userId);
    const [anvar] = await listCandidates(db, { q: 'анвар' });
    await setStatus(db, anvar.id, 'rejected');

    expect(await names({ stage: 'selection' })).toEqual(['Ravi']);
    expect(await names({ status: 'rejected' })).toEqual(['Анвар']);
    expect(await names({ country: 'VN' })).toEqual(['Nguyen']);
    expect(await names({})).toHaveLength(3);
  });
});

describe('deleteCandidate', () => {
  it('deletes a candidate together with the stage history', async () => {
    const { id } = await createCandidate(db, base, userId);
    await deleteCandidate(db, id);
    expect(await getCandidate(db, id)).toBeNull();
    expect(await listStageHistory(db, id)).toEqual([]);
  });

  it('refuses a candidate with expenses', async () => {
    const { id } = await createCandidate(db, base, userId);
    await db.insert(expenses).values({
      candidateId: id,
      category: 'flight',
      date: '2026-11-01',
      amountMinor: 100_00,
      currency: 'MDL',
      baseAmountMinor: 100_00,
      createdByUserId: userId,
    });
    await expect(deleteCandidate(db, id)).rejects.toThrow(new AppError('candidates.errors.hasRecords'));
    expect(await getCandidate(db, id)).not.toBeNull();
  });

  it('refuses a candidate with documents', async () => {
    const { id } = await createCandidate(db, base, userId);
    await db.insert(documents).values({
      candidateId: id,
      type: 'passport',
      fileName: 'passport.pdf',
      storedPath: 'x/passport.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 10,
      uploadedByUserId: userId,
    });
    await expect(deleteCandidate(db, id)).rejects.toThrow(new AppError('candidates.errors.hasRecords'));
  });
});
