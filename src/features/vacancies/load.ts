import { notFound } from 'next/navigation';
import { cache } from 'react';
import { db } from '@/db';
import { getVacancy, type Vacancy } from './service';

/** Vacancy for the `[id]` URL segment, cached per request; 404 when missing. */
export const loadVacancy = cache(async (rawId: string): Promise<Vacancy> => {
  const id = Number(rawId);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();
  return (await getVacancy(db, id)) ?? notFound();
});
