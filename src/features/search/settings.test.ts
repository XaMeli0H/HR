import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BaseDb, Db } from '@/db';
import { roomSettings } from '@/db/schema';
import { AppError } from '@/lib/action';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import { getSearchSettings, setSearchSettings } from './settings';

let base: BaseDb;
let a: Db;
let b: Db;

beforeEach(async () => {
  base = await createBaseTestDb();
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
});

/** The message key and the field of the error a call fails with. */
async function failure(call: Promise<unknown>): Promise<{ key: string; field?: string }> {
  try {
    await call;
  } catch (error) {
    if (error instanceof AppError) return { key: error.key, field: error.field };
    throw error;
  }
  throw new Error('expected the call to fail');
}

async function writeRaw(db: Db, key: string, value: string): Promise<void> {
  await db
    .insert(roomSettings)
    .values({ roomId: db.roomId, key, value })
    .onConflictDoUpdate({ target: [roomSettings.roomId, roomSettings.key], set: { value } });
}

describe('getSearchSettings', () => {
  it('is off and has no limit in a room where nothing was ever set', async () => {
    expect(await getSearchSettings(a)).toEqual({ enabled: false, monthlyLimitUsd: null });
  });

  it('reads what was saved', async () => {
    await setSearchSettings(a, { enabled: true, monthlyLimitUsd: 25 });
    expect(await getSearchSettings(a)).toEqual({ enabled: true, monthlyLimitUsd: 25 });
  });

  it('counts a broken stored limit as no limit, and the section as off', async () => {
    await writeRaw(a, 'searchEnabled', '1');
    for (const broken of ['', 'abc', '0', '-5', '2.5', '10001', '1e3']) {
      await writeRaw(a, 'searchMonthlyLimitUsd', broken);
      expect(await getSearchSettings(a), broken).toEqual({ enabled: false, monthlyLimitUsd: null });
    }
  });

  it('counts anything but the saved "on" mark as off', async () => {
    await writeRaw(a, 'searchMonthlyLimitUsd', '25');
    for (const value of ['0', '', 'true', 'yes']) {
      await writeRaw(a, 'searchEnabled', value);
      expect(await getSearchSettings(a), value).toEqual({ enabled: false, monthlyLimitUsd: 25 });
    }
  });
});

describe('setSearchSettings', () => {
  it('refuses to turn the section on without a limit', async () => {
    expect(await failure(setSearchSettings(a, { enabled: true, monthlyLimitUsd: null }))).toEqual({
      key: 'search.errors.limitRequired',
      field: 'monthlyLimitUsd',
    });
    expect(await getSearchSettings(a)).toEqual({ enabled: false, monthlyLimitUsd: null });
  });

  it('refuses a limit that is not a whole number of dollars from 1 to 10 000', async () => {
    for (const bad of [0, -1, 2.5, 10_001, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(await failure(setSearchSettings(a, { enabled: true, monthlyLimitUsd: bad })), String(bad)).toEqual({
        key: 'search.errors.limitInvalid',
        field: 'monthlyLimitUsd',
      });
      expect(await failure(setSearchSettings(a, { enabled: false, monthlyLimitUsd: bad })), String(bad)).toEqual({
        key: 'search.errors.limitInvalid',
        field: 'monthlyLimitUsd',
      });
    }
    expect(await getSearchSettings(a)).toEqual({ enabled: false, monthlyLimitUsd: null });
  });

  it('accepts the smallest and the largest limit', async () => {
    await setSearchSettings(a, { enabled: true, monthlyLimitUsd: 1 });
    expect(await getSearchSettings(a)).toEqual({ enabled: true, monthlyLimitUsd: 1 });
    await setSearchSettings(a, { enabled: true, monthlyLimitUsd: 10_000 });
    expect(await getSearchSettings(a)).toEqual({ enabled: true, monthlyLimitUsd: 10_000 });
  });

  it('changes the limit of a section that is on', async () => {
    await setSearchSettings(a, { enabled: true, monthlyLimitUsd: 25 });
    await setSearchSettings(a, { enabled: true, monthlyLimitUsd: 40 });
    expect(await getSearchSettings(a)).toEqual({ enabled: true, monthlyLimitUsd: 40 });
  });

  it('keeps the limit when the section is turned off without naming one', async () => {
    await setSearchSettings(a, { enabled: true, monthlyLimitUsd: 25 });
    await setSearchSettings(a, { enabled: false, monthlyLimitUsd: null });
    expect(await getSearchSettings(a)).toEqual({ enabled: false, monthlyLimitUsd: 25 });
  });

  it('saves a limit named together with turning the section off', async () => {
    await setSearchSettings(a, { enabled: true, monthlyLimitUsd: 25 });
    await setSearchSettings(a, { enabled: false, monthlyLimitUsd: 60 });
    expect(await getSearchSettings(a)).toEqual({ enabled: false, monthlyLimitUsd: 60 });
  });

  it('turns off a section that never had a limit', async () => {
    await setSearchSettings(a, { enabled: false, monthlyLimitUsd: null });
    expect(await getSearchSettings(a)).toEqual({ enabled: false, monthlyLimitUsd: null });
  });

  it('does not touch the other settings of the room', async () => {
    await writeRaw(a, 'staleDays', '30');
    await setSearchSettings(a, { enabled: true, monthlyLimitUsd: 25 });
    const [row] = await a
      .select()
      .from(roomSettings)
      .where(and(eq(roomSettings.roomId, a.roomId), eq(roomSettings.key, 'staleDays')));
    expect(row.value).toBe('30');
  });
});

describe('rooms', () => {
  it('keeps the settings of one room apart from another', async () => {
    await setSearchSettings(a, { enabled: true, monthlyLimitUsd: 25 });
    expect(await getSearchSettings(b)).toEqual({ enabled: false, monthlyLimitUsd: null });

    await setSearchSettings(b, { enabled: true, monthlyLimitUsd: 300 });
    await setSearchSettings(a, { enabled: false, monthlyLimitUsd: null });
    expect(await getSearchSettings(a)).toEqual({ enabled: false, monthlyLimitUsd: 25 });
    expect(await getSearchSettings(b)).toEqual({ enabled: true, monthlyLimitUsd: 300 });
  });
});
