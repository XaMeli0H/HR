import { eq, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { candidates } from '@/db/schema';
import { listAccruals } from '@/features/commission/service';
import { listExpenses } from '@/features/expenses/service';
import { STAGES, type Stage } from '@/lib/stages';

/** Active candidates per stage; every stage is present, empty ones with 0. */
export async function stageCounts(db: Db): Promise<Record<Stage, number>> {
  const rows = await db
    .select({ stage: candidates.stage, count: sql<number>`count(*)` })
    .from(candidates)
    .where(eq(candidates.status, 'active'))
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
