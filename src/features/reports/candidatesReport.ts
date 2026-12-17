import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '@/db';
import { CANDIDATE_STATUSES, REJECTION_REASONS, type CandidateStatus, type RejectionReason } from '@/db/enums';
import { candidates, placements, stageHistory, users, vacancyCandidates } from '@/db/schema';
import { daysBetween, dayOf } from '@/lib/dates';
import { STAGES, type Stage } from '@/lib/stages';

/*
 * The «Кандидаты» report: who was added in the period (by the day added, app time
 * zone; no period = everybody), split by recruiter, stage, outcome and rejection
 * reason, plus the average time from being added to reaching the «working» stage.
 */

/** «Approved by the employer»: a vacancy link at `approved` or later (`hired`). */
const APPROVED_LINK_STAGES = ['approved', 'hired'] as const;
/** «Hired»: a placement that started work (working or ended), or a vacancy link at `hired`. */
const HIRED_PLACEMENT_STATUSES = ['working', 'ended'] as const;
const WORKING_STAGE: Stage = 'working';

export type CandidatesCounts = {
  total: number;
  active: number;
  approved: number;
  hired: number;
  rejected: number;
};

export type RecruiterRow = CandidatesCounts & { userId: number | null; name: string | null };

export type CandidatesReport = {
  totals: CandidatesCounts & { byStatus: Record<CandidateStatus, number> };
  byRecruiter: RecruiterRow[];
  /** active candidates per current stage */
  byStage: { stage: Stage; active: number }[];
  /** rejected candidates per reason; `null` = no reason recorded */
  rejections: { reason: RejectionReason | null; count: number }[];
  /** average whole days from being added to first reaching «working»; null when nobody reached it */
  avgDaysToWork: number | null;
  /** how many candidates the average is over */
  reachedWork: number;
};

const emptyCounts = (): CandidatesCounts => ({ total: 0, active: 0, approved: 0, hired: 0, rejected: 0 });

export async function candidatesReport(db: Db, { from, to }: { from?: string; to?: string } = {}): Promise<CandidatesReport> {
  const all = await db
    .select({
      id: candidates.id,
      createdAt: candidates.createdAt,
      status: candidates.status,
      stage: candidates.stage,
      rejectionReason: candidates.rejectionReason,
      responsibleUserId: candidates.responsibleUserId,
      responsibleName: users.name,
    })
    .from(candidates)
    .leftJoin(users, eq(users.id, candidates.responsibleUserId))
    .where(eq(candidates.roomId, db.roomId));
  const list = all.filter((c) => {
    if (!from && !to) return true;
    const day = dayOf(c.createdAt);
    return (!from || day >= from) && (!to || day <= to);
  });
  const ids = list.map((c) => c.id);

  const [links, hiredPlacements, reachedWork] = ids.length
    ? await Promise.all([
        db
          .select({ candidateId: vacancyCandidates.candidateId, stage: vacancyCandidates.stage })
          .from(vacancyCandidates)
          .where(
            and(
              eq(vacancyCandidates.roomId, db.roomId),
              inArray(vacancyCandidates.stage, [...APPROVED_LINK_STAGES]),
            ),
          ),
        db
          .select({ candidateId: placements.candidateId })
          .from(placements)
          .where(and(eq(placements.roomId, db.roomId), inArray(placements.status, [...HIRED_PLACEMENT_STATUSES]))),
        db
          .select({ candidateId: stageHistory.candidateId, at: stageHistory.at })
          .from(stageHistory)
          .where(and(eq(stageHistory.roomId, db.roomId), eq(stageHistory.toStage, WORKING_STAGE))),
      ])
    : [[], [], []];

  const approved = new Set(links.map((l) => l.candidateId));
  const hired = new Set([
    ...hiredPlacements.map((p) => p.candidateId),
    ...links.filter((l) => l.stage === 'hired').map((l) => l.candidateId),
  ]);
  const firstWork = new Map<number, number>();
  for (const r of reachedWork) {
    const seen = firstWork.get(r.candidateId);
    if (seen === undefined || r.at < seen) firstWork.set(r.candidateId, r.at);
  }

  const totals = emptyCounts();
  const byStatus = Object.fromEntries(CANDIDATE_STATUSES.map((s) => [s, 0])) as Record<CandidateStatus, number>;
  const recruiters = new Map<number | null, RecruiterRow>();
  const stageCount = new Map<Stage, number>();
  const reasons = new Map<RejectionReason | null, number>();
  let workDays = 0;
  let workCount = 0;

  for (const c of list) {
    const key = c.responsibleUserId;
    let row = recruiters.get(key);
    if (!row) {
      row = { userId: key, name: c.responsibleName, ...emptyCounts() };
      recruiters.set(key, row);
    }
    const add = (field: keyof CandidatesCounts) => {
      totals[field] += 1;
      row[field] += 1;
    };
    add('total');
    byStatus[c.status] += 1;
    if (c.status === 'active') {
      add('active');
      stageCount.set(c.stage, (stageCount.get(c.stage) ?? 0) + 1);
    }
    if (approved.has(c.id) || hired.has(c.id)) add('approved');
    if (hired.has(c.id)) add('hired');
    if (c.status === 'rejected') {
      add('rejected');
      const reason = (c.rejectionReason as RejectionReason | null) ?? null;
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    }
    const work = firstWork.get(c.id);
    if (work !== undefined) {
      workDays += Math.max(0, daysBetween(dayOf(c.createdAt), dayOf(work)));
      workCount += 1;
    }
  }

  return {
    totals: { ...totals, byStatus },
    // Named recruiters by name (fixed collation), «no responsible person» last.
    byRecruiter: [...recruiters.values()].sort((a, b) =>
      a.name === null ? 1 : b.name === null ? -1 : a.name.localeCompare(b.name, 'ru') || (a.userId ?? 0) - (b.userId ?? 0),
    ),
    byStage: STAGES.map((stage) => ({ stage, active: stageCount.get(stage) ?? 0 })),
    rejections: [...REJECTION_REASONS, null]
      .map((reason) => ({ reason, count: reasons.get(reason) ?? 0 }))
      .filter((r) => r.count > 0),
    avgDaysToWork: workCount ? Math.round(workDays / workCount) : null,
    reachedWork: workCount,
  };
}
