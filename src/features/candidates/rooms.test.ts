import { beforeEach, describe, expect, it } from 'vitest';
import type { BaseDb, Db } from '@/db';
import { createEmployer } from '@/features/employers/service';
import { createPlacement } from '@/features/placements/service';
import { createFirstUser, createUser } from '@/features/settings/service';
import { createVacancy } from '@/features/vacancies/service';
import { AppError } from '@/lib/action';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import {
  changeStage,
  createCandidate,
  deleteCandidate,
  getCandidate,
  listCandidateOptions,
  listCandidates,
  listCandidatesPage,
  listStageHistory,
  setStatus,
  updateCandidate,
  type Candidate,
} from './service';

let base: BaseDb;
let a: Db;
let b: Db;
let hostId: number;
let userA: number;
let userB: number;
let ravi: Candidate;

const input = { firstName: 'Ravi', lastName: 'Kumar', country: 'IN', passportNumber: 'P123' };
const notFound = new AppError('candidates.errors.notFound');
const userNotFound = new AppError('settings.errors.userNotFound');

beforeEach(async () => {
  base = await createBaseTestDb();
  hostId = (await createFirstUser(base, { login: 'host', name: 'Host', password: 'password1' })).id;
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
  userA = (await createUser(a, { login: 'anna', name: 'Anna', password: 'password1' })).id;
  userB = (await createUser(b, { login: 'boris', name: 'Boris', password: 'password1' })).id;
  ravi = await createCandidate(a, { ...input, responsibleUserId: userA }, userA);
  ravi = await changeStage(a, { candidateId: ravi.id, toStage: 'selection' }, userA);
});

async function expectAUnchanged() {
  expect(await getCandidate(a, ravi.id)).toEqual(ravi);
  expect((await listStageHistory(a, ravi.id)).map((h) => h.toStage)).toEqual(['search', 'selection']);
}

describe('candidates in another room', () => {
  it('are not listed, counted or found', async () => {
    expect(await listCandidates(b)).toEqual([]);
    expect(await listCandidates(b, { q: 'ravi' })).toEqual([]);
    expect(await listCandidatesPage(b, { status: 'all' })).toMatchObject({ rows: [], total: 0, hidden: 0 });
    expect(await listCandidatesPage(b, {})).toMatchObject({ rows: [], total: 0, hidden: 0 });
    expect(await listCandidateOptions(b)).toEqual([]);
    expect(await getCandidate(b, ravi.id)).toBeNull();
    expect(await listStageHistory(b, ravi.id)).toEqual([]);
    // Room A still sees its own.
    expect((await listCandidates(a)).map((c) => c.id)).toEqual([ravi.id]);
    expect(await listCandidateOptions(a)).toEqual([{ id: ravi.id, name: 'Ravi Kumar' }]);
  });

  it('cannot be changed, moved, re-statused or deleted', async () => {
    await expect(updateCandidate(b, ravi.id, { ...input, firstName: 'Hacked' })).rejects.toThrow(notFound);
    await expect(changeStage(b, { candidateId: ravi.id, toStage: 'visa_permit' }, userB)).rejects.toThrow(notFound);
    await expect(setStatus(b, ravi.id, 'archived')).rejects.toThrow(notFound);
    await expect(setStatus(b, ravi.id, 'active')).rejects.toThrow(notFound);
    await expect(deleteCandidate(b, ravi.id)).rejects.toThrow(notFound);
    await expectAUnchanged();
  });

  it('cannot be moved to working through a placement of another room', async () => {
    const employerId = (await createEmployer(a, { name: 'Kaufland' })).id;
    const vacancyId = (await createVacancy(a, { employerId, title: 'Picker', salaryMinor: 1_200_000, defaultCommissionBps: 1000 })).id;
    await createPlacement(a, { candidateId: ravi.id, vacancyId, agreedAt: '2026-11-01' });
    await expect(changeStage(b, { candidateId: ravi.id, toStage: 'working' }, userB)).rejects.toThrow(notFound);
    await expect(setStatus(b, ravi.id, 'archived')).rejects.toThrow(notFound);
    await expectAUnchanged();
  });

  it('stage history and stage-since of a room come from its own history only', async () => {
    const own = await createCandidate(b, { firstName: 'Olga', lastName: 'B', country: 'UA' }, userB);
    expect(own.roomId).toBe(b.roomId);
    const [item] = await listCandidates(b);
    expect(item.id).toBe(own.id);
    expect(item.stageSince).toBe(own.createdAt);
    expect((await listStageHistory(b, own.id)).map((h) => h.roomId)).toEqual([b.roomId]);
    expect((await listStageHistory(a, own.id))).toEqual([]);
  });
});

describe('responsible person', () => {
  it('must be an employee of the room or a host', async () => {
    await expect(createCandidate(b, { ...input, responsibleUserId: userA }, userB)).rejects.toThrow(userNotFound);
    await expect(createCandidate(b, { ...input, responsibleUserId: 9999 }, userB)).rejects.toThrow(userNotFound);
    expect(await listCandidates(b)).toEqual([]);

    await expect(updateCandidate(a, ravi.id, { ...input, responsibleUserId: userB })).rejects.toThrow(userNotFound);
    await expectAUnchanged();

    expect((await createCandidate(b, { ...input, responsibleUserId: userB }, userB)).responsibleUserId).toBe(userB);
    expect((await createCandidate(b, { ...input, responsibleUserId: hostId }, userB)).responsibleUserId).toBe(hostId);
    expect((await updateCandidate(a, ravi.id, { ...input, responsibleUserId: hostId })).responsibleUserId).toBe(hostId);
    expect((await updateCandidate(a, ravi.id, { ...input, responsibleUserId: null })).responsibleUserId).toBeNull();
  });
});
