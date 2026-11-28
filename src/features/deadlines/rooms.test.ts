import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BaseDb, Db } from '@/db';
import { createCandidate, updateCandidate } from '@/features/candidates/service';
import { addDocument } from '@/features/documents/service';
import { createFirstUser, createUser } from '@/features/settings/service';
import { AppError } from '@/lib/action';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import { countOverdue, listCandidateReminders, listReminders } from './reminders';
import {
  completeDeadline,
  createDeadline,
  deleteDeadline,
  listDeadlines,
  listDoneDeadlines,
  reopenDeadline,
  type Deadline,
} from './service';

const TODAY = '2026-06-10';

let root: string;
let base: BaseDb;
let a: Db;
let b: Db;
let hostId: number;
let userA: number;
let userB: number;
let ravi: number;
let open: Deadline;
let done: Deadline;
let general: Deadline;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'hr-deadlines-rooms-'));
  process.env.HR_UPLOAD_DIR = root;
  base = await createBaseTestDb();
  hostId = (await createFirstUser(base, { login: 'host', name: 'Host', password: 'password1' })).id;
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
  userA = (await createUser(a, { login: 'anna', name: 'Anna', password: 'password1' })).id;
  userB = (await createUser(b, { login: 'boris', name: 'Boris', password: 'password1' })).id;
  const input = { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' };
  ravi = (await createCandidate(a, input, userA)).id;
  await updateCandidate(a, ravi, { ...input, passportExpiry: '2026-06-20' });
  await addDocument(
    a,
    { candidateId: ravi, type: 'visa', fileName: 'v.pdf', bytes: new TextEncoder().encode('%PDF-1.7'), expiresAt: '2026-06-01' },
    userA,
  );
  open = await createDeadline(a, { candidateId: ravi, title: 'Visa', dueDate: '2026-06-05', assignedUserId: userA });
  done = await completeDeadline(a, (await createDeadline(a, { candidateId: ravi, title: 'Done', dueDate: '2026-06-01' })).id);
  general = await createDeadline(a, { title: 'Office', dueDate: '2026-06-02' });
});

afterEach(async () => {
  delete process.env.HR_UPLOAD_DIR;
  await rm(root, { recursive: true, force: true });
});

async function expectAUnchanged() {
  expect(await listDeadlines(a, { includeDone: true })).toEqual(
    expect.arrayContaining([expect.objectContaining(open), expect.objectContaining(done), expect.objectContaining(general)]),
  );
  expect(await listDeadlines(a, { includeDone: true })).toHaveLength(3);
}

describe('deadlines in another room', () => {
  it('belong to the room they were created in', () => {
    expect([open.roomId, done.roomId, general.roomId]).toEqual([a.roomId, a.roomId, a.roomId]);
  });

  it('are not listed', async () => {
    expect(await listDeadlines(b)).toEqual([]);
    expect(await listDeadlines(b, { includeDone: true })).toEqual([]);
    expect(await listDeadlines(b, { candidateId: ravi, includeDone: true })).toEqual([]);
    expect(await listDoneDeadlines(b)).toEqual([]);
    expect((await listDoneDeadlines(a)).map((d) => d.id)).toEqual([done.id]);
  });

  it('cannot be completed, reopened or deleted', async () => {
    const notFound = new AppError('deadlines.errors.notFound');
    await expect(completeDeadline(b, open.id)).rejects.toThrow(notFound);
    await expect(reopenDeadline(b, done.id)).rejects.toThrow(notFound);
    await expect(deleteDeadline(b, open.id)).rejects.toThrow(notFound);
    await expect(deleteDeadline(b, general.id)).rejects.toThrow(notFound);
    await expectAUnchanged();
  });

  it('cannot be created on a candidate of another room', async () => {
    await expect(createDeadline(b, { candidateId: ravi, title: 'X', dueDate: TODAY })).rejects.toThrow(
      new AppError('candidates.errors.notFound', 'candidateId'),
    );
    expect(await listDeadlines(b, { includeDone: true })).toEqual([]);
    await expectAUnchanged();
  });

  it('can be assigned only to an employee of the room or a host', async () => {
    await expect(createDeadline(b, { title: 'X', dueDate: TODAY, assignedUserId: userA })).rejects.toThrow(
      new AppError('deadlines.errors.userNotFound', 'assignedUserId'),
    );
    expect(await listDeadlines(b)).toEqual([]);
    expect((await createDeadline(b, { title: 'Own', dueDate: TODAY, assignedUserId: userB })).assignedUserId).toBe(userB);
    expect((await createDeadline(b, { title: 'Host', dueDate: TODAY, assignedUserId: hostId })).assignedUserId).toBe(hostId);
  });
});

describe('reminders in another room', () => {
  it('are empty: no manual, document or passport reminders leak', async () => {
    expect(await listReminders(b, { today: TODAY, horizonDays: null })).toEqual([]);
    expect(await listReminders(b, { today: TODAY, horizonDays: null, candidateId: ravi })).toEqual([]);
    expect(await countOverdue(b, TODAY)).toBe(0);
    expect(await listCandidateReminders(b, ravi, TODAY)).toEqual([]);
    // Room A sees all three sources.
    const own = await listReminders(a, { today: TODAY, horizonDays: null });
    expect(own.map((r) => r.source).sort()).toEqual(['document', 'manual', 'manual', 'passport']);
    expect(await countOverdue(a, TODAY)).toBe(3);
    expect(await listCandidateReminders(a, ravi, TODAY)).toHaveLength(3);
  });
});
