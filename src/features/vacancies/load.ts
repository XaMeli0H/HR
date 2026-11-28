import { notFound } from 'next/navigation';
import { cache } from 'react';
import { roomDb } from '@/lib/room';
import { getVacancy, type Vacancy } from './service';

/** Vacancy for the `[id]` URL segment, cached per request; 404 when missing. */
export const loadVacancy = cache(async (rawId: string): Promise<Vacancy> => {
  const db = await roomDb();
  const id = Number(rawId);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();
  return (await getVacancy(db, id)) ?? notFound();
});
