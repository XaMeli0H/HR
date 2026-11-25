'use server';

import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { authedAction } from '@/lib/action';
import { idSchema } from './schema';
import { deleteDocument } from './service';

/** Uploads go through the `/api/files` route handler (body size); deletion is a plain action. */
export const deleteDocumentAction = authedAction(idSchema, async ({ id }) => {
  await deleteDocument(db, id);
  revalidatePath('/candidates', 'layout');
});
