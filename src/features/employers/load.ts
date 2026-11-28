import { notFound } from 'next/navigation';
import { cache } from 'react';
import { roomDb } from '@/lib/room';
import { getEmployer, type Employer } from './service';

/** Employer for the `[id]` URL segment, cached per request; 404 when missing. */
export const loadEmployer = cache(async (rawId: string): Promise<Employer> => {
  const db = await roomDb();
  const id = Number(rawId);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();
  return (await getEmployer(db, id)) ?? notFound();
});
