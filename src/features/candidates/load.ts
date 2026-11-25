import { notFound } from 'next/navigation';
import { cache } from 'react';
import { db } from '@/db';
import { getCandidate, type Candidate } from './service';

/**
 * Candidate for the card routes, from the `[id]` URL segment. Cached per
 * request so the layout and the tab page share one query; 404 when missing.
 */
export const loadCandidate = cache(async (rawId: string): Promise<Candidate> => {
  const id = Number(rawId);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();
  return (await getCandidate(db, id)) ?? notFound();
});
