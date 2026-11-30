'use server';

import { revalidatePath } from 'next/cache';
import { syncHousingAfterChange } from '@/features/housing/service';
import { authedAction } from '@/lib/action';
import { idSchema } from './schema';
import { deleteDocument, getDocument } from './service';

/** Documents whose expiry can set a planned check-out. */
const PERMIT_TYPES: readonly string[] = ['work_permit', 'residence_permit'];

/** Uploads go through the `/api/files` route handler (body size); deletion is a plain action. */
export const deleteDocumentAction = authedAction(idSchema, async ({ id }, _user, db) => {
  const doc = await getDocument(db, id);
  await deleteDocument(db, id);
  if (doc && PERMIT_TYPES.includes(doc.type)) {
    await syncHousingAfterChange(db, { candidateId: doc.candidateId });
    revalidatePath('/housing', 'layout');
  }
  revalidatePath('/candidates', 'layout');
});
