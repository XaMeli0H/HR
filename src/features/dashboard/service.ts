import { and, eq, ne, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import type { DocumentType } from '@/db/enums';
import { candidates, users } from '@/db/schema';
import { lastStageChange } from '@/features/candidates/service';
import { daysOnStage } from '@/features/candidates/tracker';
import { listAccruals } from '@/features/commission/service';
import { listReminders, type Reminder, type ReminderSource } from '@/features/deadlines/reminders';
import { listExpenses } from '@/features/expenses/service';
import { STAGES, type Stage } from '@/lib/stages';

/** Active candidates per stage; every stage is present, empty ones with 0. */
export async function stageCounts(db: Db): Promise<Record<Stage, number>> {
  const rows = await db
    .select({ stage: candidates.stage, count: sql<number>`count(*)` })
    .from(candidates)
    .where(and(eq(candidates.roomId, db.roomId), eq(candidates.status, 'active')))
    .groupBy(candidates.stage);
  const counts = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<Stage, number>;
  for (const row of rows) counts[row.stage] = Number(row.count);
  return counts;
}

/** Sum of base-currency expenses dated in `month` (`YYYY-MM`). */
export async function expensesForMonth(db: Db, month: string): Promise<number> {
  const rows = await listExpenses(db, { from: `${month}-01`, to: `${month}-31` });
  return rows.reduce((sum, e) => sum + e.baseAmountMinor, 0);
}

/** Base-currency commission of one period: all accrued rows (received ones included) and the received ones. */
export async function commissionForPeriod(
  db: Db,
  period: string,
): Promise<{ accruedBaseMinor: number; receivedBaseMinor: number }> {
  const rows = await listAccruals(db, { period });
  let accruedBaseMinor = 0;
  let receivedBaseMinor = 0;
  for (const r of rows) {
    accruedBaseMinor += r.baseAmountMinor;
    if (r.status === 'received') receivedBaseMinor += r.baseAmountMinor;
  }
  return { accruedBaseMinor, receivedBaseMinor };
}

/** From this many days on one stage a candidate is shown in the warning tone. */
export const STAGE_WARNING_DAYS = 14;
/** From this many days on one stage a candidate is shown in the danger tone. */
export const STAGE_DANGER_DAYS = 30;

export type AttentionRow = {
  candidateId: number;
  name: string;
  country: string;
  stage: Stage;
  daysOnStage: number;
  nextReminder: {
    dueDate: string;
    title: string;
    overdue: boolean;
    source: ReminderSource;
    documentType?: DocumentType;
    /** a housing reminder's bed, needed for its text */
    place?: Reminder['place'];
    leaseEnd?: string;
  } | null;
  responsibleName: string | null;
};

/**
 * Active candidates that are not on the last stage, the longest on their stage first
 * (ties by id), cut to `limit`. Two queries and a merge: the candidates with their
 * stage-since value, and all open reminders once. `opts.reminders` lets the page share
 * a list it already has: it must hold ALL open reminders (no horizon, overdue ones
 * included), in any order (the earliest per candidate is picked here); `opts.today` is then
 * not used. `daysOnStage` is the tracker's calendar-day rule.
 */
export async function attentionList(
  db: Db,
  opts: { now: number; today: string; limit: number; reminders?: readonly Reminder[] },
): Promise<AttentionRow[]> {
  const lastChange = lastStageChange(db);
  const [rows, reminders] = await Promise.all([
    db
      .select({
        id: candidates.id,
        firstName: candidates.firstName,
        lastName: candidates.lastName,
        country: candidates.country,
        stage: candidates.stage,
        responsibleName: users.name,
        stageSince: sql<number>`coalesce(${lastChange.at}, ${candidates.createdAt})`,
      })
      .from(candidates)
      .leftJoin(lastChange, eq(lastChange.candidateId, candidates.id))
      .leftJoin(users, eq(users.id, candidates.responsibleUserId))
      .where(
        and(
          eq(candidates.roomId, db.roomId),
          eq(candidates.status, 'active'),
          ne(candidates.stage, STAGES[STAGES.length - 1]),
        ),
      ),
    opts.reminders ?? listReminders(db, { today: opts.today, horizonDays: null }),
  ]);

  // The earliest due date per candidate, whatever the order of the list (a tie keeps the first met).
  const next = new Map<number, Reminder>();
  for (const r of reminders) {
    if (r.candidateId === null) continue;
    const seen = next.get(r.candidateId);
    if (!seen || r.dueDate < seen.dueDate) next.set(r.candidateId, r);
  }

  return rows
    .map((row): AttentionRow => {
      const r = next.get(row.id);
      return {
        candidateId: row.id,
        name: `${row.firstName} ${row.lastName}`,
        country: row.country,
        stage: row.stage,
        daysOnStage: daysOnStage(Number(row.stageSince), opts.now),
        nextReminder: r
          ? {
              dueDate: r.dueDate,
              title: r.title,
              overdue: r.overdue,
              source: r.source,
              ...(r.documentType ? { documentType: r.documentType } : {}),
              ...(r.place ? { place: r.place } : {}),
              ...(r.leaseEnd ? { leaseEnd: r.leaseEnd } : {}),
            }
          : null,
        responsibleName: row.responsibleName,
      };
    })
    .sort((a, b) => b.daysOnStage - a.daysOnStage || a.candidateId - b.candidateId)
    .slice(0, opts.limit);
}
