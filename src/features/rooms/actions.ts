'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { db, inRoom } from '@/db';
import { loadDemo, loadDemoHousing } from '@/db/seed';
import { assertEmailFree, createInvited, issueLink } from '@/features/settings/invites';
import { sendLink } from '@/features/settings/inviteMail';
import { userSchema } from '@/features/settings/schema';
import { createHost, setHostPassword } from '@/features/settings/service';
import { AppError, hostAction } from '@/lib/action';
import { getCurrentUser, moveCurrentSession } from '@/lib/auth';
import { createRoomSchema, hostPasswordSchema, renameRoomSchema, roomIdSchema } from './schema';
import { createRoom, deleteRoom, renameRoom } from './service';

/** The demo data is written through the services, row by row: give a slow database time. */
async function demoInto(roomId: number, hostId: number): Promise<void> {
  const result = await loadDemo(db, roomId, hostId);
  if (result === 'notFound') throw new AppError('rooms.errors.notFound');
  if (result === 'notEmpty') throw new AppError('rooms.errors.notEmpty');
}

export const createRoomAction = hostAction(createRoomSchema, async ({ name, demo, ownerName, ownerEmail }, host) => {
  if (ownerEmail) await assertEmailFree(db, ownerEmail, 'ownerEmail');
  const room = await createRoom(db, name);
  // Shown at once, also when the demo load below fails: the page then says it is incomplete.
  revalidatePath('/rooms');
  if (demo !== undefined) await demoInto(room.id, host.id);
  let invite = null;
  if (ownerName && ownerEmail) {
    const owner = await createInvited(inRoom(db, room.id), { name: ownerName, email: ownerEmail, isOwner: true });
    invite = await sendLink('invite', { email: owner.login, name: owner.name }, await issueLink(db, owner.id, 'invite'));
  }
  revalidatePath('/rooms');
  return { id: room.id, invite };
});

export const loadDemoAction = hostAction(roomIdSchema, async ({ id }, host) => {
  await demoInto(id, host.id);
  revalidatePath('/rooms');
});

export const loadDemoHousingAction = hostAction(roomIdSchema, async ({ id }, host) => {
  const result = await loadDemoHousing(db, id, host.id);
  if (result === 'notFound') throw new AppError('rooms.errors.notFound');
  if (result === 'hasHousing') throw new AppError('rooms.errors.hasHousing');
  if (result === 'fewPeople') throw new AppError('rooms.errors.fewPeople');
  revalidatePath('/rooms');
  revalidatePath('/housing');
});

export const renameRoomAction = hostAction(renameRoomSchema, async ({ id, name }) => {
  await renameRoom(db, id, name);
  revalidatePath('/', 'layout');
});

export const deleteRoomAction = hostAction(roomIdSchema, async ({ id }) => {
  await deleteRoom(db, id);
  revalidatePath('/', 'layout');
});

/** The host starts working in a room: the whole application then shows that room. */
export const enterRoomAction = hostAction(roomIdSchema, async ({ id }) => {
  if (!(await moveCurrentSession(db, id))) throw new AppError('rooms.errors.notFound');
  revalidatePath('/', 'layout');
  redirect('/');
});

/** The host goes back to the rooms page (a form action; does nothing for anybody else). */
export async function leaveRoomAction(): Promise<void> {
  const user = await getCurrentUser();
  if (user?.isHost) {
    await moveCurrentSession(db, null);
    revalidatePath('/', 'layout');
  }
  redirect('/rooms');
}

/** The room the current session is in now (null outside a room or signed out); for open tabs. */
export async function currentRoomIdAction(): Promise<number | null> {
  return (await getCurrentUser())?.roomId ?? null;
}

export const createHostAction = hostAction(userSchema, async (input) => {
  await createHost(db, input);
  revalidatePath('/rooms');
});

export const setHostPasswordAction = hostAction(hostPasswordSchema, async ({ password }, host) => {
  await setHostPassword(db, host.id, password);
});
