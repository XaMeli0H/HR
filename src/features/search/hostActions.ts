'use server';

import { revalidatePath } from 'next/cache';
import { db, inRoom } from '@/db';
import { getRoom } from '@/features/rooms/service';
import { AppError, hostAction } from '@/lib/action';
import { roomSearchSchema } from './hostSchema';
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
