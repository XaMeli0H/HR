import { beforeEach, describe, expect, it } from 'vitest';
import type { BaseDb, Db } from '@/db';
import { searchUsage } from '@/db/schema';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import { searchOfRooms } from './host';
import { setSearchSettings } from './settings';

let base: BaseDb;
let a: Db;
let b: Db;
let c: Db;

beforeEach(async () => {
  base = await createBaseTestDb();
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
  c = await addTestRoom(base, 'C');
});

async function spend(db: Db, month: string, costMicroUsd: number, state: 'reserved' | 'done' = 'done'): Promise<void> {
  await db
    .insert(searchUsage)
    .values({ roomId: db.roomId, month, day: `${month}-01`, step: 'screen', model: 'm', state, costMicroUsd, createdAt: 0 });
}

describe('searchOfRooms', () => {
  it('leaves out a room with neither settings nor spending', async () => {
    await setSearchSettings(a, { enabled: true, monthlyLimitUsd: 25 });
    const rooms = await searchOfRooms(base, '2026-12');
    expect([...rooms.keys()]).toEqual([a.roomId]);
    expect(rooms.get(a.roomId)).toEqual({ enabled: true, monthlyLimitUsd: 25, spentMicroUsd: 0 });
  });

  it('adds up the named month of each room apart, reserved and done alike', async () => {
    await setSearchSettings(a, { enabled: true, monthlyLimitUsd: 25 });
    await setSearchSettings(b, { enabled: true, monthlyLimitUsd: 40 });
    await spend(a, '2026-12', 100);
    await spend(a, '2026-12', 20, 'reserved');
    await spend(a, '2026-11', 5000);
    await spend(b, '2026-12', 7);
    const rooms = await searchOfRooms(base, '2026-12');
    expect(rooms.get(a.roomId)).toEqual({ enabled: true, monthlyLimitUsd: 25, spentMicroUsd: 120 });
    expect(rooms.get(b.roomId)).toEqual({ enabled: true, monthlyLimitUsd: 40, spentMicroUsd: 7 });
    expect(rooms.has(c.roomId)).toBe(false);
  });

  it('still shows what a turned off room has spent', async () => {
    await setSearchSettings(a, { enabled: true, monthlyLimitUsd: 25 });
    await setSearchSettings(a, { enabled: false, monthlyLimitUsd: null });
    await spend(a, '2026-12', 300);
    await spend(c, '2026-12', 9);
    const rooms = await searchOfRooms(base, '2026-12');
    expect(rooms.get(a.roomId)).toEqual({ enabled: false, monthlyLimitUsd: 25, spentMicroUsd: 300 });
    expect(rooms.get(c.roomId)).toEqual({ enabled: false, monthlyLimitUsd: null, spentMicroUsd: 9 });
  });
});
