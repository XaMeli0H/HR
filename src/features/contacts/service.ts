import { and, desc, eq } from 'drizzle-orm';
import { cache } from 'react';
import type { Db } from '@/db';
import type { ContactChannel } from '@/db/enums';
import { candidateContacts, candidates, users } from '@/db/schema';
import { AppError } from '@/lib/action';

export type Contact = typeof candidateContacts.$inferSelect;

export type ContactInput = {
  candidateId: number;
  /** `YYYY-MM-DD`. */
  contactedOn: string;
  channel: ContactChannel;
  result: string;
  nextContactOn?: string | null;
};

export type ContactListItem = Contact & { userName: string | null };

export type LastContact = {
  contactedOn: string;
  channel: ContactChannel;
  result: string;
  nextContactOn: string | null;
};

export async function addContact(db: Db, input: ContactInput, userId?: number): Promise<Contact> {
  const [candidate] = await db
    .select({ id: candidates.id })
    .from(candidates)
    .where(and(eq(candidates.id, input.candidateId), eq(candidates.roomId, db.roomId)));
  if (!candidate) throw new AppError('candidates.errors.notFound', 'candidateId');
  const result = input.result.trim();
  if (!result) throw new AppError('contacts.errors.resultRequired', 'result');
  const [row] = await db
    .insert(candidateContacts)
    .values({
      roomId: db.roomId,
      candidateId: input.candidateId,
      contactedOn: input.contactedOn,
      channel: input.channel,
      result,
      nextContactOn: input.nextContactOn || null,
      userId: userId ?? null,
      createdAt: Date.now(),
    })
    .returning();
  return row;
}

/** Newest first. */
export async function listContacts(db: Db, candidateId: number): Promise<ContactListItem[]> {
  const rows = await db
    .select({ contact: candidateContacts, userName: users.name })
    .from(candidateContacts)
    .leftJoin(users, eq(users.id, candidateContacts.userId))
    .where(and(eq(candidateContacts.roomId, db.roomId), eq(candidateContacts.candidateId, candidateId)))
    .orderBy(desc(candidateContacts.contactedOn), desc(candidateContacts.id));
  return rows.map((r) => ({ ...r.contact, userName: r.userName }));
}

/** The latest contact of every candidate of the room that has one, in one query. */
export const lastContacts = cache(readLastContacts);

/** Read once per page: lists and follow-ups share the result. */
async function readLastContacts(db: Db): Promise<Map<number, LastContact>> {
  const rows = await db
    .select({
      candidateId: candidateContacts.candidateId,
      contactedOn: candidateContacts.contactedOn,
      channel: candidateContacts.channel,
      result: candidateContacts.result,
      nextContactOn: candidateContacts.nextContactOn,
    })
    .from(candidateContacts)
    .where(eq(candidateContacts.roomId, db.roomId))
    .orderBy(desc(candidateContacts.contactedOn), desc(candidateContacts.id));
  const map = new Map<number, LastContact>();
  // Newest first: the first row seen for a candidate is its latest contact.
  for (const { candidateId, ...rest } of rows) if (!map.has(candidateId)) map.set(candidateId, rest);
  return map;
}

export async function deleteContact(db: Db, id: number): Promise<void> {
  const deleted = await db
    .delete(candidateContacts)
    .where(and(eq(candidateContacts.id, id), eq(candidateContacts.roomId, db.roomId)))
    .returning({ id: candidateContacts.id });
  if (deleted.length === 0) throw new AppError('contacts.errors.notFound');
}
