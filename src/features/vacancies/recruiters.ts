import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '@/db';
import { vacancyRecruiters } from '@/db/schema';

/**
 * Recruiters of a vacancy. The first one is `vacancies.responsibleUserId`; the others are rows
 * of `vacancyRecruiters`. Together they are equal: every one of them fills the vacancy.
 */

/** The recruiters besides the first, by vacancy (of one vacancy or the whole room). */
export async function extraRecruiters(db: Db, vacancyId?: number): Promise<Map<number, number[]>> {
  const rows = await db
    .select({ vacancyId: vacancyRecruiters.vacancyId, userId: vacancyRecruiters.userId })
    .from(vacancyRecruiters)
    .where(
      and(eq(vacancyRecruiters.roomId, db.roomId), vacancyId === undefined ? undefined : eq(vacancyRecruiters.vacancyId, vacancyId)),
    )
    .orderBy(asc(vacancyRecruiters.id));
  const map = new Map<number, number[]>();
  for (const r of rows) map.set(r.vacancyId, [...(map.get(r.vacancyId) ?? []), r.userId]);
  return map;
}

/** Every recruiter of the vacancy, the first one first; empty = not handed over yet. */
export function recruiterIdsOf(
  vacancy: { id: number; responsibleUserId: number | null },
  extra: ReadonlyMap<number, number[]>,
): number[] {
  const ids = [vacancy.responsibleUserId, ...(extra.get(vacancy.id) ?? [])];
  return [...new Set(ids.filter((id): id is number => id !== null))];
}
