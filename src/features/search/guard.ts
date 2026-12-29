import { notFound } from 'next/navigation';
import { cache } from 'react';
import type { z } from 'zod';
import type { Db } from '@/db';
import { AppError, authedAction } from '@/lib/action';
import { currentRoom, type RoomSession } from '@/lib/room';
import { getSearchSettings } from './settings';

/*
 * The search is off in every room until the host turns it on: its pages are then
 * "not found" and its actions refuse.
 */

/** Whether the room has the search turned on; asked once per request. */
export const isSearchEnabled = cache(async (db: Db): Promise<boolean> => (await getSearchSettings(db)).enabled);

/** For actions: throws when the room has no search. Reads the settings afresh. */
export async function assertSearchEnabled(db: Db): Promise<void> {
  if (!(await getSearchSettings(db)).enabled) throw new AppError('search.errors.disabled');
}

/** For pages: the room of the session, or "not found" when its search is off. */
export async function searchRoom(): Promise<RoomSession> {
  const session = await currentRoom();
  if (!(await isSearchEnabled(session.db))) notFound();
  return session;
}

/** `authedAction` that also refuses when the room has no search. */
export function searchAction<S extends z.ZodType, T>(
  schema: S,
  fn: Parameters<typeof authedAction<S, T>>[1],
): ReturnType<typeof authedAction<S, T>> {
  return authedAction(schema, async (input, user, db) => {
    await assertSearchEnabled(db);
    return fn(input, user, db);
  });
}
