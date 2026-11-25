import { notFound } from 'next/navigation';
import { cache } from 'react';
import { db } from '@/db';
import { getEmployer, type Employer } from './service';

/** Employer for the `[id]` URL segment, cached per request; 404 when missing. */
export const loadEmployer = cache(async (rawId: string): Promise<Employer> => {
  const id = Number(rawId);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();
  return (await getEmployer(db, id)) ?? notFound();
});
