import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db';
import { eq } from 'drizzle-orm';
import { documents, expenses, placements } from '@/db/schema';
import { AppError } from '@/lib/action';
import { createTestDb } from '@/test/db';
import { createUser } from '@/features/settings/service';
import { createEmployer } from '@/features/employers/service';
import { createPlacement, endPlacement, getActivePlacement } from '@/features/placements/service';
import { createVacancy } from '@/features/vacancies/service';
import { today } from '@/lib/dates';
import {
  changeStage,
  createCandidate,
  deleteCandidate,
  getCandidate,
  listCandidateOptions,
  listCandidates,
  listCandidatesPage,
  listFunnelColumns,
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

  it('refuses candidates that are not active until they are reactivated', async () => {
    const { id } = await createCandidate(db, base, userId);
    await setStatus(db, id, 'withdrawn');
    await expect(changeStage(db, { candidateId: id, toStage: 'selection' }, userId)).rejects.toThrow(
      new AppError('candidates.errors.notActive'),
    );
    expect(await listStageHistory(db, id)).toHaveLength(1);

    await setStatus(db, id, 'active');
    await changeStage(db, { candidateId: id, toStage: 'selection' }, userId);
    expect((await getCandidate(db, id))?.stage).toBe('selection');
  });

  it('refuses an unknown candidate', async () => {
    await expect(changeStage(db, { candidateId: 999, toStage: 'selection' }, userId)).rejects.toThrow(
      new AppError('candidates.errors.notFound'),
    );
  });
});

describe('changeStage to working or commission', () => {
  let vacancyId: number;

  beforeEach(async () => {
    const employerId = (await createEmployer(db, { name: 'Kaufland' })).id;
    vacancyId = (await createVacancy(db, { employerId, title: 'Picker', salaryMinor: 1_200_000, defaultCommissionBps: 1000 })).id;
  });

  it('refuses without an agreed or working placement', async () => {
    const { id } = await createCandidate(db, base, userId);
    for (const toStage of ['working', 'commission'] as const) {
      await expect(changeStage(db, { candidateId: id, toStage }, userId)).rejects.toThrow(
        new AppError('placements.errors.noActivePlacement'),
      );
    }
    // An ended placement (set directly: ending needs the stage "working", which this test must not reach).
    const ended = await createPlacement(db, { candidateId: id, vacancyId, agreedAt: '2026-11-01', startDate: '2026-11-02' });
    await db.update(placements).set({ status: 'ended', endDate: '2026-11-20' }).where(eq(placements.id, ended.id));
    await expect(changeStage(db, { candidateId: id, toStage: 'working' }, userId)).rejects.toThrow(
      new AppError('placements.errors.noActivePlacement'),
    );
    expect((await getCandidate(db, id))?.stage).toBe('search');
    expect(await listStageHistory(db, id)).toHaveLength(1);
  });

  it('marks the placement working and fills an empty start date with today', async () => {
    const { id } = await createCandidate(db, base, userId);
    const placement = await createPlacement(db, { candidateId: id, vacancyId, agreedAt: '2026-11-01' });
    await changeStage(db, { candidateId: id, toStage: 'working' }, userId);
    expect(await getActivePlacement(db, id)).toMatchObject({ id: placement.id, status: 'working', startDate: today() });
    await changeStage(db, { candidateId: id, toStage: 'commission' }, userId);
    expect((await getCandidate(db, id))?.stage).toBe('commission');
  });

  it('moving back from working leaves the placement working (revertStart is the undo)', async () => {
    const { id } = await createCandidate(db, base, userId);
    await createPlacement(db, { candidateId: id, vacancyId, agreedAt: '2026-11-01', startDate: '2026-11-15' });
    await changeStage(db, { candidateId: id, toStage: 'working' }, userId);
    await changeStage(db, { candidateId: id, toStage: 'paperwork' }, userId);
    expect(await getActivePlacement(db, id)).toMatchObject({ status: 'working', startDate: '2026-11-15' });
  });

  it('moving straight to commission starts the agreed placement like working does', async () => {
    const { id } = await createCandidate(db, base, userId);
    const other = await createCandidate(db, { ...base, firstName: 'Anvar' }, userId);
    const placement = await createPlacement(db, { candidateId: id, vacancyId, agreedAt: '2026-11-01' });
    await createPlacement(db, { candidateId: other.id, vacancyId, agreedAt: '2026-11-01', startDate: '2026-11-15' });
    await changeStage(db, { candidateId: id, toStage: 'commission' }, userId);
    await changeStage(db, { candidateId: other.id, toStage: 'commission' }, userId);
    expect(await getActivePlacement(db, id)).toMatchObject({ id: placement.id, status: 'working', startDate: today() });
    expect(await getActivePlacement(db, other.id)).toMatchObject({ status: 'working', startDate: '2026-11-15' });
  });

  it('keeps a start date that is already set', async () => {
    const { id } = await createCandidate(db, base, userId);
    await createPlacement(db, { candidateId: id, vacancyId, agreedAt: '2026-11-01', startDate: '2026-11-15' });
    await changeStage(db, { candidateId: id, toStage: 'working' }, userId);
    expect(await getActivePlacement(db, id)).toMatchObject({ status: 'working', startDate: '2026-11-15' });
  });
});

describe('setStatus with a placement', () => {
  let vacancyId: number;

  beforeEach(async () => {
    const employerId = (await createEmployer(db, { name: 'Kaufland' })).id;
    vacancyId = (await createVacancy(db, { employerId, title: 'Picker', salaryMinor: 1_200_000, defaultCommissionBps: 1000 })).id;
  });

  it('refuses rejecting or withdrawing someone with a working placement until it is ended', async () => {
    const { id } = await createCandidate(db, base, userId);
    const placement = await createPlacement(db, { candidateId: id, vacancyId, agreedAt: '2026-11-01', startDate: '2026-11-02' });
    await changeStage(db, { candidateId: id, toStage: 'working' }, userId);
    for (const status of ['rejected', 'withdrawn'] as const) {
      await expect(setStatus(db, id, status)).rejects.toThrow(new AppError('candidates.errors.hasWorkingPlacement'));
    }
    expect((await getCandidate(db, id))?.status).toBe('active');
    await endPlacement(db, placement.id, '2026-11-20');
    expect((await setStatus(db, id, 'withdrawn')).status).toBe('withdrawn');
  });

  it('refuses archiving someone with a working placement; allows it once the placement is ended', async () => {
    const { id } = await createCandidate(db, base, userId);
    const placement = await createPlacement(db, { candidateId: id, vacancyId, agreedAt: '2026-11-01', startDate: '2026-11-02' });
    await changeStage(db, { candidateId: id, toStage: 'working' }, userId);
    await expect(setStatus(db, id, 'archived')).rejects.toThrow(new AppError('candidates.errors.hasWorkingPlacement'));
    expect((await getCandidate(db, id))?.status).toBe('active');
    await endPlacement(db, placement.id, '2026-11-20');
    expect((await setStatus(db, id, 'archived')).status).toBe('archived');
    expect((await setStatus(db, id, 'active')).status).toBe('active');
  });

  it('allows it with only an agreed placement', async () => {
    const { id } = await createCandidate(db, base, userId);
    await createPlacement(db, { candidateId: id, vacancyId, agreedAt: '2026-11-01', startDate: '2026-11-02' });
    expect((await setStatus(db, id, 'rejected')).status).toBe('rejected');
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

describe('archived candidates', () => {
  let ravi: number;
  let anvar: number;
  let chen: number;

  beforeEach(async () => {
    ravi = (await createCandidate(db, { ...base, passportNumber: 'Z1234567' }, userId)).id;
    anvar = (await createCandidate(db, { firstName: 'Анвар', lastName: 'Каримов', country: 'UZ' }, userId)).id;
    chen = (await createCandidate(db, { firstName: 'Chen', lastName: 'Li', country: 'CN' }, userId)).id;
    await setStatus(db, anvar, 'archived');
    await setStatus(db, chen, 'rejected');
  });

  const ids = (rows: { id: number }[]) => rows.map((r) => r.id).sort((a, b) => a - b);

  it('the list page shows active only by default and counts the hidden ones', async () => {
    const page = await listCandidatesPage(db, {});
    expect(ids(page.rows)).toEqual([ravi]);
    expect(page.total).toBe(1);
    expect(page.hidden).toBe(2);
  });

  it('a status choice shows that status; "all" shows everyone and hides nothing', async () => {
    const archived = await listCandidatesPage(db, { status: 'archived' });
    expect(archived.rows.map((r) => [r.id, r.status])).toEqual([[anvar, 'archived']]);
    expect(archived.hidden).toBe(2);
    const all = await listCandidatesPage(db, { status: 'all' });
    expect(ids(all.rows)).toEqual([ravi, anvar, chen]);
    expect(all.hidden).toBe(0);
  });

  it('the hidden count respects the other filters (search finds an archived person under "all")', async () => {
    const found = await listCandidatesPage(db, { q: 'каримов' });
    expect(found.rows).toEqual([]);
    expect(found.hidden).toBe(1);
    expect(ids((await listCandidatesPage(db, { q: 'каримов', status: 'all' })).rows)).toEqual([anvar]);
  });

  it('reactivation brings the candidate back to the default list', async () => {
    await setStatus(db, anvar, 'active');
    expect(ids((await listCandidatesPage(db, {})).rows)).toEqual([ravi, anvar]);
  });

  it('the funnel and the candidate picker are built from active candidates only', async () => {
    const funnel = await listFunnelColumns(db);
    expect(funnel.flatMap((c) => c.items.map((i) => i.id))).toEqual([ravi]);
    expect(funnel.find((c) => c.stage === 'search')?.total).toBe(1);
    expect(await listCandidateOptions(db)).toEqual([{ id: ravi, name: 'Ravi Kumar' }]);
  });

  it('an archived candidate cannot change stage', async () => {
    await expect(changeStage(db, { candidateId: anvar, toStage: 'selection' }, userId)).rejects.toThrow(
      new AppError('candidates.errors.notActive'),
    );
  });
});

describe('pages', () => {
  it('returns the requested slice of 50 and the total over all matching rows', async () => {
    for (let i = 0; i < 120; i++) await createCandidate(db, { ...base, firstName: `P${i}` }, userId);
    const first = await listCandidatesPage(db, { page: 1 });
    expect(first).toMatchObject({ total: 120, page: 1, pageCount: 3, hidden: 0 });
    expect(first.rows).toHaveLength(50);
    const last = await listCandidatesPage(db, { page: 3 });
    expect(last.rows.map((r) => r.firstName)).toEqual(Array.from({ length: 20 }, (_, i) => `P${19 - i}`));
    expect((await listCandidatesPage(db, { page: 99 })).page).toBe(3);
  });

  it('the funnel shows at most 50 cards per column, longest on the stage first, with the full count', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      for (let i = 0; i < 60; i++) {
        vi.setSystemTime(1_000_000 + i);
        await createCandidate(db, { ...base, firstName: `P${i}` }, userId);
      }
    } finally {
      vi.useRealTimers();
    }
    const [search, selection] = await listFunnelColumns(db);
    expect(search.total).toBe(60);
    expect(search.items).toHaveLength(50);
    expect(search.items[0].firstName).toBe('P0');
    expect(selection).toMatchObject({ total: 0, items: [] });
  });
});

describe('stageSince', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is each candidate’s own last stage change', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    const a = await createCandidate(db, base, userId);
    const b = await createCandidate(db, { ...base, firstName: 'Bilal' }, userId);
    vi.setSystemTime(2_000_000);
    await changeStage(db, { candidateId: a.id, toStage: 'selection' }, userId);
    vi.setSystemTime(3_000_000);
    await changeStage(db, { candidateId: b.id, toStage: 'selection' }, userId);
    vi.setSystemTime(4_000_000);
    const c = await createCandidate(db, { ...base, firstName: 'Chen' }, userId);

    const since = Object.fromEntries((await listCandidates(db)).map((x) => [x.id, x.stageSince]));
    expect(since).toEqual({ [a.id]: 2_000_000, [b.id]: 3_000_000, [c.id]: 4_000_000 });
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
