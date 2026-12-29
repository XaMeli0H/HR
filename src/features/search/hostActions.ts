'use server';

import { revalidatePath } from 'next/cache';
import { db, inRoom } from '@/db';
import { roomIdSchema } from '@/features/rooms/schema';
import { getRoom } from '@/features/rooms/service';
import { AppError, hostAction } from '@/lib/action';
import { roomSearchSchema } from './hostSchema';
import { wipeSearch } from './remove';
import { setSearchSettings } from './settings';

/** Turning the search off erases nothing: the limit and all that was collected stay. */
export const setRoomSearchAction = hostAction(roomSearchSchema, async ({ id, enabled, monthlyLimitUsd }) => {
  const room = await getRoom(db, id);
  if (!room) throw new AppError('rooms.errors.notFound');
  await setSearchSettings(inRoom(db, room.id), { enabled, monthlyLimitUsd });
  revalidatePath('/rooms');
  // The room's menu shows or hides the section.
  revalidatePath('/', 'layout');
});

/** For good: everything the room's search has collected. */
export const wipeRoomSearchAction = hostAction(roomIdSchema, async ({ id }) => {
  const room = await getRoom(db, id);
  if (!room) throw new AppError('rooms.errors.notFound');
  await wipeSearch(inRoom(db, room.id));
  revalidatePath('/rooms');
});
