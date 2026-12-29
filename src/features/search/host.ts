import { and, eq, inArray, sum } from 'drizzle-orm';
import { ALL_ROOMS, type BaseDb } from '@/db';
import { roomSettings, searchUsage } from '@/db/schema';
import { readSearchSettings, SEARCH_SETTING_KEYS } from './settings';

/** What the host's list of rooms says about the search of one room. */
export type RoomSearch = { enabled: boolean; monthlyLimitUsd: number | null; spentMicroUsd: number };

export const SEARCH_OFF: RoomSearch = { enabled: false, monthlyLimitUsd: null, spentMicroUsd: 0 };

/** The search of every room at once: its switch, its limit, and what the month has cost. Rooms with neither are absent. */
export async function searchOfRooms(base: BaseDb, month: string): Promise<Map<number, RoomSearch>> {
  const [settings, spending] = await Promise.all([
    base
      .select()
      .from(roomSettings)
      .where(and(ALL_ROOMS, inArray(roomSettings.key, SEARCH_SETTING_KEYS))),
    base
      .select({ roomId: searchUsage.roomId, spent: sum(searchUsage.costMicroUsd).mapWith(Number) })
      .from(searchUsage)
      .where(and(ALL_ROOMS, eq(searchUsage.month, month)))
      .groupBy(searchUsage.roomId),
  ]);

  const rows = new Map<number, typeof settings>();
  for (const row of settings) rows.set(row.roomId, [...(rows.get(row.roomId) ?? []), row]);

  const rooms = new Map<number, RoomSearch>();
  for (const [roomId, own] of rows) rooms.set(roomId, { ...readSearchSettings(own), spentMicroUsd: 0 });
  for (const { roomId, spent } of spending) rooms.set(roomId, { ...(rooms.get(roomId) ?? SEARCH_OFF), spentMicroUsd: spent });
  return rooms;
}
