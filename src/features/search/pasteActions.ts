'use server';

import { revalidatePath } from 'next/cache';
import { searchAction } from './guard';
import { ingestPasted } from './ingest';
import { pasteSchema } from './pasteSchema';
import type { PasteResult } from './pasteView';

/** Takes pasted adverts in. No model here: the queue sorts them later. */
export const pasteAdvertsAction = searchAction(pasteSchema, async (input, _user, db): Promise<PasteResult> => {
  const { received, added, repeats, rescreened, dropped, similar, cut } = await ingestPasted(db, input, Date.now());
  // The new numbers are wanted by the table of sources and by the queue above the tabs.
  revalidatePath('/search', 'layout');
  return { received, added, repeats, rescreened, dropped, similar, cut };
});
