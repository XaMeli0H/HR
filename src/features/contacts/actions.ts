'use server';

import { revalidatePath } from 'next/cache';
import { authedAction } from '@/lib/action';
import { addContactSchema, contactIdSchema } from './schema';
import { addContact, deleteContact } from './service';

/** The last contact shows on the card and in the candidates list, the dashboard and reports. */
function revalidateContacts() {
  revalidatePath('/candidates', 'layout');
  revalidatePath('/');
}

export const addContactAction = authedAction(addContactSchema, async (input, user, db) => {
  const { id } = await addContact(db, input, user.id);
  revalidateContacts();
  return { id };
});

export const deleteContactAction = authedAction(contactIdSchema, async ({ id }, _user, db) => {
  await deleteContact(db, id);
  revalidateContacts();
});
