import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { AppError } from '@/lib/action';
import { storage } from '@/lib/storage';
import { addTestRoom, createTestDb } from '@/test/db';
import { createCandidate, deleteCandidate } from '../candidates/service';
import { archiveEmployer, createEmployer } from '../employers/service';
import { createUser } from '../settings/service';
import {
  addVacancyCandidate,
  addVacancyFile,
  deleteVacancyFile,
  getVacancyFile,
  listStaleVacancies,
  listVacancyCandidates,
  listVacancyFiles,
  hiredCount,
  listVacancyHistory,
  removeVacancyCandidate,
  stageCounts,
  updateVacancyCandidate,
} from './pipeline';
import { createVacancy, deleteVacancy, getVacancy, updateVacancy } from './service';

let db: Db;
let employerId: number;
let vacancyId: number;
let userId: number;
let ravi: number;
let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'hr-vacancy-files-'));
  process.env.HR_UPLOAD_DIR = root;
  db = await createTestDb();
  employerId = (await createEmployer(db, { name: 'Агро Плюс' })).id;
  userId = (await createUser(db, { login: 'anna', name: 'Anna', password: 'password1' })).id;
  vacancyId = (await createVacancy(db, { employerId, title: 'Водитель', openedAt: '2026-10-01' }, userId)).id;
  ravi = (await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, userId)).id;
});

afterEach(async () => {
  delete process.env.HR_UPLOAD_DIR;
  await rm(root, { recursive: true, force: true });
});

const pdf = new TextEncoder().encode('%PDF-1.4\n%test\n');

describe('candidates of a vacancy', () => {
  it('adds a candidate once, moves them through stages and keeps client feedback', async () => {
    const row = await addVacancyCandidate(db, vacancyId, ravi, userId);
    expect(row).toMatchObject({ stage: 'proposed', candidateName: 'Ravi Kumar' });
    await expect(addVacancyCandidate(db, vacancyId, ravi, userId)).rejects.toThrow(
      new AppError('vacancies.errors.candidateAlreadyAdded', 'candidateId'),
    );
    await updateVacancyCandidate(db, row.id, { stage: 'interview', clientFeedback: 'Хорошо говорит по-русски' }, userId);
    const [saved] = await listVacancyCandidates(db, vacancyId);
    expect(saved).toMatchObject({ stage: 'interview', clientFeedback: 'Хорошо говорит по-русски' });
    expect(stageCounts(await listVacancyCandidates(db, vacancyId))).toEqual({ interview: 1 });
  });

  it('does not keep a candidate from being deleted; the history stays', async () => {
    await addVacancyCandidate(db, vacancyId, ravi, userId);
    await deleteCandidate(db, ravi);
    expect(await listVacancyCandidates(db, vacancyId)).toEqual([]);
    expect((await listVacancyHistory(db, vacancyId)).find((h) => h.action === 'candidate_added')?.candidateName).toBeNull();
  });

  it('refuses a candidate of another room', async () => {
    const other = await addTestRoom(db, 'Other room');
    const otherUser = (await createUser(other, { login: 'boris', name: 'Boris', password: 'password1' })).id;
    const stranger = (await createCandidate(other, { firstName: 'Ana', lastName: 'Popa', country: 'MD' }, otherUser)).id;
    await expect(addVacancyCandidate(db, vacancyId, stranger)).rejects.toThrow(
      new AppError('vacancies.errors.candidateNotFound', 'candidateId'),
    );
    expect(await listVacancyCandidates(other, vacancyId)).toEqual([]);
  });

  it('writes the whole story into the history, newest first', async () => {
    const row = await addVacancyCandidate(db, vacancyId, ravi, userId);
    await updateVacancyCandidate(db, row.id, { stage: 'hired', clientFeedback: 'Берём' }, userId);
    await updateVacancy(db, vacancyId, { employerId, title: 'Водитель', status: 'closed', result: 'Закрыта: нанят 1' }, userId);
    await removeVacancyCandidate(db, row.id, userId);
    const history = await listVacancyHistory(db, vacancyId);
    expect(history.map((h) => h.action).reverse()).toEqual([
      'created',
      'candidate_added',
      'candidate_stage',
      'feedback',
      'status',
      'candidate_removed',
    ]);
    expect(history.find((h) => h.action === 'candidate_stage')).toMatchObject({
      candidateName: 'Ravi Kumar',
      userName: 'Anna',
      data: { from: 'proposed', to: 'hired' },
    });
    expect(history.find((h) => h.action === 'status')?.data).toMatchObject({ from: 'new', to: 'closed' });
  });
});

describe('files of a vacancy', () => {
  it('stores, lists and deletes a file', async () => {
    const file = await addVacancyFile(db, vacancyId, { fileName: 'Описание.pdf', bytes: pdf }, userId);
    expect(file.storedPath.startsWith('vacancies/')).toBe(true);
    expect((await listVacancyFiles(db, vacancyId)).map((f) => f.fileName)).toEqual(['Описание.pdf']);
    expect(new TextDecoder().decode(await storage.read(file.storedPath))).toContain('%PDF');
    expect(await deleteVacancyFile(db, file.id, userId)).toBe(vacancyId);
    expect(await getVacancyFile(db, file.id)).toBeNull();
    await expect(storage.read(file.storedPath)).rejects.toThrow();
  });

  it('refuses a file whose content does not match its name', async () => {
    await expect(
      addVacancyFile(db, vacancyId, { fileName: 'fake.pdf', bytes: new TextEncoder().encode('<html>') }),
    ).rejects.toThrow(new AppError('documents.errors.contentMismatch', 'file'));
  });

  it('goes away with the vacancy, together with its candidates and history', async () => {
    const file = await addVacancyFile(db, vacancyId, { fileName: 'a.pdf', bytes: pdf });
    await addVacancyCandidate(db, vacancyId, ravi);
    await deleteVacancy(db, vacancyId);
    expect(await getVacancy(db, vacancyId)).toBeNull();
    expect(await getVacancyFile(db, file.id)).toBeNull();
    expect(await listVacancyHistory(db, vacancyId)).toEqual([]);
    await expect(storage.read(file.storedPath)).rejects.toThrow();
  });
});

describe('listStaleVacancies', () => {
  it('lists active vacancies open too long or past their search period', async () => {
    const fresh = await createVacancy(db, { employerId, title: 'Свежая', openedAt: '2026-12-01' });
    const overdue = await createVacancy(db, { employerId, title: 'Срок вышел', openedAt: '2026-12-01', searchUntil: '2026-12-10' });
    await createVacancy(db, { employerId, title: 'Закрыта', openedAt: '2026-01-01', status: 'closed' });
    await createVacancy(db, { employerId, title: 'Отменена', openedAt: '2026-01-01', status: 'cancelled' });
    const paused = await createVacancy(db, { employerId, title: 'Пауза', openedAt: '2026-09-01', status: 'paused' });
    const stale = await listStaleVacancies(db, '2026-12-16');
    expect(stale.map((v) => v.title)).toEqual(['Пауза', 'Водитель', 'Срок вышел']);
    expect(stale.find((v) => v.id === paused.id)?.openDays).toBe(106);
    expect(stale.find((v) => v.id === overdue.id)?.overdueSince).toBe('2026-12-10');
    expect(stale.some((v) => v.id === fresh.id)).toBe(false);
  });

  it('leaves out vacancies of an archived employer', async () => {
    await archiveEmployer(db, employerId);
    expect(await listStaleVacancies(db, '2026-12-16')).toEqual([]);
  });
});

describe('hiredCount', () => {
  it('counts hired on the vacancy and placed through it, each person once, without cancelled placements', () => {
    const rows = [
      { candidateId: 1, stage: 'hired' as const },
      { candidateId: 2, stage: 'interview' as const },
      { candidateId: 3, stage: 'hired' as const },
    ];
    const placed = [
      { candidateId: 1, status: 'working' as const }, // both: hired on the vacancy and placed
      { candidateId: 4, status: 'agreed' as const },
      { candidateId: 5, status: 'ended' as const },
      { candidateId: 6, status: 'cancelled' as const },
    ];
    expect(hiredCount(rows, placed)).toBe(4);
    expect(hiredCount([], [])).toBe(0);
    expect(hiredCount([{ candidateId: 6, stage: 'rejected' }], [{ candidateId: 6, status: 'cancelled' }])).toBe(0);
  });
});
