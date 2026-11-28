import { redirect } from 'next/navigation';
import { cache } from 'react';
import { db as appDb, inRoom, type Db } from '@/db';
import { getCurrentUser, requireUser, type SessionUser } from './auth';

/**
 * The room of the current request. Pages, actions and route handlers take their database
 * from here: it is bound to the room of the signed-in session, so room data can only be
 * read and written inside that room.
 */

export type Room = { id: number; name: string };
export type RoomSession = { user: SessionUser; room: Room; db: Db };

function roomSessionOf(user: SessionUser): RoomSession | null {
  if (user.roomId === null) return null;
  return { user, room: { id: user.roomId, name: user.roomName ?? '' }, db: inRoom(appDb, user.roomId) };
}

/**
 * For pages: the signed-in user, their room and its database. Redirects to /login when
 * nobody is signed in, and a host who has not entered a room to the rooms page.
 */
export const currentRoom = cache(async (): Promise<RoomSession> => {
  return roomSessionOf(await requireUser()) ?? redirect('/rooms');
});

/** For pages: the database of the current room (see `currentRoom`). */
export async function roomDb(): Promise<Db> {
  return (await currentRoom()).db;
}

/** For actions and route handlers: the same without redirects; null when there is no signed-in user in a room. */
export async function sessionRoom(): Promise<RoomSession | null> {
  const user = await getCurrentUser();
  return user ? roomSessionOf(user) : null;
}

/** For the host's pages: the signed-in host; everybody else goes to the application (or to /login). */
export async function requireHost(): Promise<SessionUser> {
  const user = await requireUser();
  if (!user.isHost) redirect('/');
  return user;
}
