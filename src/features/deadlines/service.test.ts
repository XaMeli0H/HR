import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { documents } from '@/db/schema';
import type { DocumentType } from '@/db/enums';
import { createCandidate, setStatus, updateCandidate } from '@/features/candidates/service';
import { createUser, deactivateUser } from '@/features/settings/service';
import { createTestDb } from '@/test/db';
import { countOverdue, listCandidateReminders, listReminders } from './reminders';
import { completeDeadline, createDeadline, deleteDeadline, listDeadlines, listDoneDeadlines, reopenDeadline } from './service';
import { deadlineFilterSchema } from './schema';

const TODAY = '2026-06-10';

let db: Db;
let userId: number;
let ravi: number;
let anna: number;

beforeEach(async () => {
  db = await createTestDb();
  userId = (await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' })).id;
  ravi = (await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, userId)).id;
  anna = (await createCandidate(db, { firstName: 'Anna', lastName: 'Petrova', country: 'UA' }, userId)).id;
});

async function addDoc(candidateId: number, type: DocumentType, expiresAt: string | null, title: string | null = null) {
  const [row] = await db
    .insert(documents)
    .values({
      roomId: db.roomId,
      candidateId,
      type,
      title,
      fileName: 'f.pdf',
      storedPath: 'f',
      mimeType: 'application/pdf',
      sizeBytes: 1,
      expiresAt,
      uploadedByUserId: userId,
      createdAt: Date.now(),
    })
    .returning();
  return row;
}

const remind = (extra = {}) => listReminders(db, { today: TODAY, horizonDays: 30, ...extra });

describe('createDeadline', () => {
  it('creates a deadline with and without a candidate', async () => {
    const a = await createDeadline(db, { title: '  Call  ', dueDate: TODAY, candidateId: ravi }, userId);
    const b = await createDeadline(db, { title: 'Pay rent', dueDate: TODAY }, userId);
    expect(a.title).toBe('Call');
    expect(a.doneAt).toBeNull();
    expect(b.candidateId).toBeNull();
  });

  it('refuses an empty title, a bad date and unknown references', async () => {
    await expect(createDeadline(db, { title: '  ', dueDate: TODAY }, userId)).rejects.toMatchObject({
      key: 'deadlines.errors.titleRequired',
    });
    await expect(createDeadline(db, { title: 'x', dueDate: '2026-02-30' }, userId)).rejects.toMatchObject({
      key: 'deadlines.errors.dateInvalid',
    });
    await expect(createDeadline(db, { title: 'x', dueDate: '10.06.2026' }, userId)).rejects.toMatchObject({
      key: 'deadlines.errors.dateInvalid',
    });
    await expect(createDeadline(db, { title: 'x', dueDate: TODAY, candidateId: 999 }, userId)).rejects.toMatchObject({
      key: 'candidates.errors.notFound',
    });
    await expect(
      createDeadline(db, { title: 'x', dueDate: TODAY, assignedUserId: 999 }, userId),
    ).rejects.toMatchObject({ key: 'deadlines.errors.userNotFound' });
  });

  it('refuses a deactivated assignee for a new deadline', async () => {
    const gone = await createUser(db, { login: 'gone', name: 'Gone', password: 'password1' });
    await deactivateUser(db, gone.id, userId);
    await expect(
      createDeadline(db, { title: 'x', dueDate: TODAY, assignedUserId: gone.id }, userId),
    ).rejects.toMatchObject({ key: 'deadlines.errors.userDeactivated', field: 'assignedUserId' });
  });
});

describe('complete, reopen, delete', () => {
  it('a done deadline disappears from reminders and comes back when reopened', async () => {
    const d = await createDeadline(db, { title: 'Call', dueDate: '2026-06-12' }, userId);
    expect(await remind()).toHaveLength(1);
    const done = await completeDeadline(db, d.id);
    expect(done.doneAt).not.toBeNull();
    expect(await remind()).toHaveLength(0);
    expect((await listDeadlines(db, { includeDone: true })).map((x) => x.id)).toEqual([d.id]);
    expect(await listDeadlines(db, {})).toHaveLength(0);
    await reopenDeadline(db, d.id);
    expect(await remind()).toHaveLength(1);
  });

  it('deletes, and refuses an unknown id', async () => {
    const d = await createDeadline(db, { title: 'Call', dueDate: TODAY }, userId);
    await deleteDeadline(db, d.id);
    expect(await listDeadlines(db, { includeDone: true })).toHaveLength(0);
    await expect(deleteDeadline(db, d.id)).rejects.toMatchObject({ key: 'deadlines.errors.notFound' });
    await expect(completeDeadline(db, 999)).rejects.toMatchObject({ key: 'deadlines.errors.notFound' });
    await expect(reopenDeadline(db, 999)).rejects.toMatchObject({ key: 'deadlines.errors.notFound' });
  });
});

describe('the /deadlines page without an upper bound and with a done list', () => {
  it('horizon "all" includes a deadline three years out', async () => {
    await createDeadline(db, { title: 'Typo year', dueDate: '2029-06-10' }, userId);
    await createDeadline(db, { title: 'Soon', dueDate: '2026-06-12', candidateId: ravi }, userId);
    expect((await remind({ horizonDays: 365 })).map((r) => r.title)).toEqual(['Soon']);
    expect((await remind({ horizonDays: null })).map((r) => r.title)).toEqual(['Soon', 'Typo year']);
    expect(deadlineFilterSchema.parse({ horizon: 'all' }).horizon).toBe('all');
    expect(deadlineFilterSchema.parse({ horizon: '90' }).horizon).toBe(90);
    expect(deadlineFilterSchema.parse({ horizon: '12' }).horizon).toBe(30);
  });

  it('lists done deadlines newest first, general ones included; reopen returns one to the open list', async () => {
    const general = await createDeadline(db, { title: 'Pay rent', dueDate: '2026-06-11' }, userId);
    const call = await createDeadline(db, { title: 'Call', dueDate: '2026-06-12', candidateId: anna }, userId);
    await createDeadline(db, { title: 'Open', dueDate: '2026-06-13' }, userId);
    await completeDeadline(db, general.id);
    await new Promise((r) => setTimeout(r, 2));
    await completeDeadline(db, call.id);

    const done = await listDoneDeadlines(db);
    expect(done.map((d) => [d.title, d.candidateName])).toEqual([
      ['Call', 'Anna Petrova'],
      ['Pay rent', null],
    ]);
    expect((await remind()).map((r) => r.title)).toEqual(['Open']);

    await reopenDeadline(db, general.id);
    expect((await listDoneDeadlines(db)).map((d) => d.title)).toEqual(['Call']);
    expect((await remind()).map((r) => r.title)).toEqual(['Pay rent', 'Open']);
  });

  it('keeps only the latest 50 done deadlines', async () => {
    for (let i = 0; i < 52; i++) {
      const d = await createDeadline(db, { title: `D${i}`, dueDate: TODAY }, userId);
      await completeDeadline(db, d.id);
    }
    const done = await listDoneDeadlines(db);
    expect(done).toHaveLength(50);
    expect(done[0].title).toBe('D51');
  });
});

describe('listReminders', () => {
  it('unions the three sources in date order', async () => {
    await updateCandidate(db, ravi, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN', passportExpiry: '2026-06-20' });
    const doc = await addDoc(ravi, 'visa', '2026-06-15', 'Work visa');
    const manual = await createDeadline(db, { title: 'Call', dueDate: '2026-06-12', candidateId: ravi }, userId);

    const list = await remind();
    expect(list.map((r) => [r.source, r.id, r.dueDate])).toEqual([
      ['manual', manual.id, '2026-06-12'],
      ['document', doc.id, '2026-06-15'],
      ['passport', ravi, '2026-06-20'],
    ]);
    expect(list[0]).toMatchObject({ title: 'Call', candidateId: ravi, candidateName: 'Ravi Kumar', daysLeft: 2 });
    expect(list[1]).toMatchObject({ title: 'Work visa', documentType: 'visa' });
    expect(list[2]).toMatchObject({ title: '', daysLeft: 10, overdue: false });
  });

  it('marks overdue with a negative daysLeft; today is not overdue', async () => {
    await createDeadline(db, { title: 'Late', dueDate: '2026-06-07' }, userId);
    await createDeadline(db, { title: 'Now', dueDate: TODAY }, userId);
    const [late, now] = await remind();
    expect(late).toMatchObject({ daysLeft: -3, overdue: true });
    expect(now).toMatchObject({ daysLeft: 0, overdue: false });
  });

  it('respects the horizon edge but always includes overdue', async () => {
    await createDeadline(db, { title: 'Edge', dueDate: '2026-07-10' }, userId);
    await createDeadline(db, { title: 'Beyond', dueDate: '2026-07-11' }, userId);
    await createDeadline(db, { title: 'Old', dueDate: '2025-01-01' }, userId);
    expect((await remind()).map((r) => r.title)).toEqual(['Old', 'Edge']);
    expect((await remind({ horizonDays: 0 })).map((r) => r.title)).toEqual(['Old']);
    expect((await remind({ horizonDays: 365 })).map((r) => r.title)).toEqual(['Old', 'Edge', 'Beyond']);
  });

  it('orders ties by source then id', async () => {
    await updateCandidate(db, ravi, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN', passportExpiry: '2026-06-15' });
    await addDoc(anna, 'visa', '2026-06-15');
    await createDeadline(db, { title: 'B', dueDate: '2026-06-15' }, userId);
    await createDeadline(db, { title: 'A', dueDate: '2026-06-15' }, userId);
    expect((await remind()).map((r) => r.source)).toEqual(['manual', 'manual', 'document', 'passport']);
    expect((await remind()).slice(0, 2).map((r) => r.title)).toEqual(['B', 'A']);
  });

  it('keeps only candidates in status active; a candidate-less deadline always stays', async () => {
    await createDeadline(db, { title: 'Ravi call', dueDate: TODAY, candidateId: ravi }, userId);
    await createDeadline(db, { title: 'General', dueDate: TODAY }, userId);
    await addDoc(ravi, 'visa', TODAY);
    await updateCandidate(db, ravi, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN', passportExpiry: TODAY });
    expect(await remind()).toHaveLength(4);
    await setStatus(db, ravi, 'rejected');
    expect((await remind()).map((r) => r.title)).toEqual(['General']);
  });

  it('drops every reminder of an archived candidate and brings them back on reactivation', async () => {
    await createDeadline(db, { title: 'Ravi call', dueDate: TODAY, candidateId: ravi }, userId);
    await createDeadline(db, { title: 'Anna call', dueDate: TODAY, candidateId: anna }, userId);
    await addDoc(ravi, 'visa', TODAY);
    await updateCandidate(db, ravi, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN', passportExpiry: TODAY });
    expect(await remind()).toHaveLength(4);
    await setStatus(db, ravi, 'archived');
    expect((await remind()).map((r) => r.candidateId)).toEqual([anna]);
    expect(await countOverdue(db, '2026-06-11')).toBe(1);
    await setStatus(db, ravi, 'active');
    expect(await remind()).toHaveLength(4);
  });

  it('renewable types: only the latest expiry per candidate and type counts', async () => {
    await addDoc(ravi, 'visa', '2026-01-01');
    const newer = await addDoc(ravi, 'visa', '2027-01-01');
    const permit = await addDoc(ravi, 'work_permit', '2026-06-20');
    const annaVisa = await addDoc(anna, 'visa', '2026-02-01');
    const list = await remind();
    expect(list.map((r) => [r.source, r.id])).toEqual([
      ['document', annaVisa.id],
      ['document', permit.id],
    ]);
    expect((await remind({ horizonDays: 400 })).map((r) => r.id)).toContain(newer.id);
    expect(list.find((r) => r.candidateId === ravi && r.documentType === 'visa')).toBeUndefined();
  });

  it('other types: every document is its own reminder', async () => {
    const july = await addDoc(ravi, 'other', '2026-07-01');
    const next = await addDoc(ravi, 'other', '2027-01-01');
    const old = await addDoc(ravi, 'insurance', '2026-01-01');
    expect((await remind()).map((r) => r.id)).toEqual([old.id, july.id]);
    expect((await remind({ horizonDays: 400 })).map((r) => r.id)).toEqual([old.id, july.id, next.id]);
  });

  it('a passport document with an expiry replaces the candidate field, per candidate', async () => {
    await updateCandidate(db, ravi, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN', passportExpiry: '2026-06-11' });
    await updateCandidate(db, anna, { firstName: 'Anna', lastName: 'Petrova', country: 'UA', passportExpiry: '2026-06-12' });
    const doc = await addDoc(ravi, 'passport', '2026-06-25');
    const list = await remind();
    expect(list.map((r) => [r.source, r.id, r.candidateId])).toEqual([
      ['passport', anna, anna],
      ['document', doc.id, ravi],
    ]);
  });

  it('a passport document without an expiry does not hide the candidate field', async () => {
    await updateCandidate(db, ravi, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN', passportExpiry: '2026-06-11' });
    await addDoc(ravi, 'passport', null);
    expect((await remind()).map((r) => r.source)).toEqual(['passport']);
  });

  it('filters by candidate without mixing two candidates', async () => {
    await updateCandidate(db, ravi, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN', passportExpiry: '2026-06-11' });
    await addDoc(anna, 'visa', '2026-06-12');
    await createDeadline(db, { title: 'Ravi call', dueDate: TODAY, candidateId: ravi }, userId);
    await createDeadline(db, { title: 'Anna call', dueDate: TODAY, candidateId: anna }, userId);
    await createDeadline(db, { title: 'General', dueDate: TODAY }, userId);
    const forRavi = await remind({ candidateId: ravi });
    expect(forRavi.map((r) => r.title)).toEqual(['Ravi call', '']);
    expect(forRavi.every((r) => r.candidateId === ravi)).toBe(true);
    const forAnna = await remind({ candidateId: anna });
    expect(forAnna.map((r) => r.source)).toEqual(['manual', 'document']);
  });
});

describe('countOverdue', () => {
  it('counts only overdue reminders', async () => {
    await createDeadline(db, { title: 'Late', dueDate: '2026-06-09' }, userId);
    await createDeadline(db, { title: 'Now', dueDate: TODAY }, userId);
    await addDoc(ravi, 'visa', '2026-01-01');
    expect(await countOverdue(db, TODAY)).toBe(2);
  });
});

describe('listCandidateReminders', () => {
  it('lists every open manual deadline of the candidate, any status or date, without duplicates', async () => {
    const far = await createDeadline(db, { title: 'Far', dueDate: '2030-01-01', candidateId: ravi, notes: 'n' }, userId);
    const near = await createDeadline(db, { title: 'Near', dueDate: '2026-06-12', candidateId: ravi, assignedUserId: userId }, userId);
    const done = await createDeadline(db, { title: 'Done', dueDate: TODAY, candidateId: ravi }, userId);
    await completeDeadline(db, done.id);
    await createDeadline(db, { title: 'Anna', dueDate: TODAY, candidateId: anna }, userId);
    await createDeadline(db, { title: 'General', dueDate: TODAY }, userId);
    const doc = await addDoc(ravi, 'visa', '2026-06-15');
    await addDoc(anna, 'visa', '2026-06-15');

    for (const status of ['active', 'rejected'] as const) {
      await setStatus(db, ravi, status);
      const list = await listCandidateReminders(db, ravi, TODAY);
      const manual = list.filter((r) => r.source === 'manual');
      expect(manual.map((r) => r.id)).toEqual([near.id, far.id]);
      expect(manual[0]).toMatchObject({ assignedUserName: 'Boss', candidateName: 'Ravi Kumar' });
      expect(manual[1].notes).toBe('n');
      expect(list.filter((r) => r.source === 'document').map((r) => r.id)).toEqual(status === 'active' ? [doc.id] : []);
      expect(list.every((r) => r.candidateId === ravi)).toBe(true);
    }
    // The global list still excludes the rejected candidate.
    expect((await remind()).map((r) => r.title)).toEqual(['Anna', 'General', '']);
  });
});
