import type { Db } from '@/db';
import { listCandidates } from '@/features/candidates/service';
import { daysOnStage } from '@/features/candidates/tracker';
import { lastContacts } from '@/features/contacts/service';
import { daysBetween, dayOf } from '@/lib/dates';
import type { Stage } from '@/lib/stages';

export type FollowUpRow = {
  candidateId: number;
  name: string;
  stage: Stage;
  responsibleUserId: number | null;
  /** `due`: the planned next contact date has come; `quiet`: no stage change and no contact for longer than the threshold */
  reason: 'due' | 'quiet';
  /** the planned next contact (for `due`) */
  nextContactOn: string | null;
  /** the last stage change or contact, whichever is later, as `YYYY-MM-DD` */
  lastActivityOn: string;
  /** whole days since `lastActivityOn` */
  quietDays: number;
};

/**
 * Active candidates to get back to: those whose planned next contact is today or earlier,
 * then those with no stage change and no contact for more than `staleDays` days (and no
 * contact planned ahead). Due ones first by date, then the quietest first.
 */
export async function followUpList(db: Db, opts: { now: number; today: string; staleDays: number }): Promise<FollowUpRow[]> {
  const [list, contacts] = await Promise.all([listCandidates(db, { status: 'active' }), lastContacts(db)]);
  const rows: FollowUpRow[] = [];
  for (const c of list) {
    const contact = contacts.get(c.id);
    const stageDay = dayOf(c.stageSince);
    const lastActivityOn = contact && contact.contactedOn > stageDay ? contact.contactedOn : stageDay;
    const quietDays = Math.max(0, daysBetween(lastActivityOn, opts.today));
    const next = contact?.nextContactOn ?? null;
    const base = {
      candidateId: c.id,
      name: `${c.firstName} ${c.lastName}`,
      stage: c.stage,
      responsibleUserId: c.responsibleUserId,
      nextContactOn: next,
      lastActivityOn,
      quietDays,
    };
    if (next && next <= opts.today) rows.push({ ...base, reason: 'due' });
    else if (!next && quietDays > opts.staleDays && daysOnStage(c.stageSince, opts.now) > opts.staleDays) {
      rows.push({ ...base, reason: 'quiet' });
    }
  }
  return rows.sort((a, b) => {
    if (a.reason !== b.reason) return a.reason === 'due' ? -1 : 1;
    if (a.reason === 'due') return a.nextContactOn!.localeCompare(b.nextContactOn!) || a.candidateId - b.candidateId;
    return b.quietDays - a.quietDays || a.candidateId - b.candidateId;
  });
}
