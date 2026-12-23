import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import type { Db } from '@/db';
import { isVacancyActive, type EmployerStatus, type RecruitmentDirection, type VacancyCandidateStage } from '@/db/enums';
import {
  auditLog,
  candidates,
  deadlines,
  employerInteractions,
  employerOffers,
  employers,
  stageHistory,
  users,
  vacancies,
  vacancyCandidates,
} from '@/db/schema';
import { dayOf, middayOf } from '@/lib/dates';
import { STAGES, type Stage } from '@/lib/stages';
import { followUpList } from './followUps';
import {
  candidateDirection,
  employerCallDue,
  employerInDirection,
  employerWaiting,
  employerWaitingLong,
  FEEDBACK_DAYS,
  addDays,
  periodRange,
  type PanelPeriod,
} from './rules';
import { listStaleVacancies } from '@/features/vacancies/pipeline';
import { extraRecruiters, recruiterIdsOf } from '@/features/vacancies/recruiters';

export type PanelOptions = {
  today: string;
  now: number;
  period: PanelPeriod;
  direction?: RecruitmentDirection;
  /** the room's «quiet candidate» threshold */
  staleDays: number;
  /** «My tasks» of this person (plus work nobody is responsible for); absent = the whole team */
  userId?: number;
};

export type PanelTaskKind = 'call' | 'offer' | 'followUp' | 'candidate' | 'feedback' | 'deadline';

export type PanelTask = {
  kind: PanelTaskKind;
  /** client, candidate or vacancy name */
  title: string;
  /** what to do or about whom, when it adds something to the title */
  detail: string | null;
  /** `YYYY-MM-DD` the task is planned for, if any */
  date: string | null;
  /** `HH:MM`, if planned */
  time: string | null;
  responsibleName: string | null;
  href: string;
  overdue: boolean;
};

export type SalesCounts = {
  /** current state */
  newEmployers: number;
  waiting: number;
  interested: number;
  callback: number;
  /** not ready yet, a possible client later */
  prospect: number;
  /** in the period */
  contacted: number;
  offersSent: number;
  vacanciesReceived: number;
};

export type RecruitingCounts = {
  /** created in the period */
  newVacancies: number;
  /** status «new»: not handed to recruiters yet */
  notHanded: number;
  /** active, no responsible recruiter */
  noResponsible: number;
  inProgress: number;
  urgent: number;
  /** active candidates by stage */
  stages: Record<Stage, number>;
  /** candidates sent to the client or at an interview */
  waitingFeedback: number;
  /** approved by the client, not hired yet */
  ready: number;
};

export type ControlCounts = {
  callClients: number;
  contactCandidates: number;
  staleVacancies: number;
  overdueTasks: number;
  waitingAfterOffer: number;
};

export type TeamRow = {
  userId: number;
  name: string;
  calls: number;
  offers: number;
  newClients: number;
  vacancies: number;
  candidates: number;
  hired: number;
  /** right now, whatever the period: active vacancies and candidates this recruiter is responsible for */
  openVacancies: number;
  activeCandidates: number;
};

export type ActivityKind =
  | 'employer_added'
  | 'call'
  | 'offer'
  | 'vacancy_received'
  | 'vacancy_handed'
  | 'candidate_added'
  | 'candidate_approved'
  | 'candidate_hired';

export type ActivityItem = {
  kind: ActivityKind;
  /** ms; offers have only a day, their creation moment stands in */
  at: number;
  userName: string | null;
  title: string;
  /** e.g. the recruiter a vacancy went to, or the vacancy of a candidate */
  detail: string | null;
  href: string;
};

export type Panel = {
  range: { from: string; to: string };
  tasks: PanelTask[];
  sales: SalesCounts;
  recruiting: RecruitingCounts;
  control: ControlCounts;
  team: TeamRow[];
  activity: ActivityItem[];
};

export const ACTIVITY_LIMIT = 30;

const WAITING_FEEDBACK: readonly VacancyCandidateStage[] = ['sent_to_client', 'interview'];

const idsIn = (value: unknown): number[] => (Array.isArray(value) ? value.filter((id) => typeof id === 'number') : []);

type AuditData = { field?: string; to?: unknown; candidateId?: unknown; responsibleUserId?: unknown; recruiters?: unknown; from?: unknown };

function parseData(text: string | null): AuditData {
  if (!text) return {};
  try {
    return JSON.parse(text) as AuditData;
  } catch {
    return {};
  }
}

/** Everything the main dashboard shows, computed from the CRM data in one pass. */
export async function loadPanel(db: Db, opts: PanelOptions): Promise<Panel> {
  const roomId = db.roomId;
  const { today, direction } = opts;
  const range = periodRange(opts.period, today);
  const inRange = (day: string) => day >= range.from && day <= range.to;
  const sinceMs = Date.parse(`${addDays(range.from, -1)}T00:00:00Z`);

  const [
    people,
    employerRows,
    vacancyRows,
    candidateRows,
    offerRows,
    interactionRows,
    pipelineRows,
    deadlineRows,
    auditRows,
    historyRows,
    followUps,
    stale,
    extra,
  ] = await Promise.all([
    db
      .select({ id: users.id, name: users.name, disabledAt: users.disabledAt })
      .from(users)
      .where(or(eq(users.roomId, roomId), isNull(users.roomId))),
    db.select().from(employers).where(eq(employers.roomId, roomId)),
    db.select().from(vacancies).where(eq(vacancies.roomId, roomId)),
    db
      .select({
        id: candidates.id,
        firstName: candidates.firstName,
        lastName: candidates.lastName,
        country: candidates.country,
        stage: candidates.stage,
        status: candidates.status,
        responsibleUserId: candidates.responsibleUserId,
        createdAt: candidates.createdAt,
      })
      .from(candidates)
      .where(eq(candidates.roomId, roomId)),
    db.select().from(employerOffers).where(eq(employerOffers.roomId, roomId)),
    db.select().from(employerInteractions).where(eq(employerInteractions.roomId, roomId)),
    db.select().from(vacancyCandidates).where(eq(vacancyCandidates.roomId, roomId)),
    db
      .select()
      .from(deadlines)
      .where(and(eq(deadlines.roomId, roomId), isNull(deadlines.doneAt))),
    db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.roomId, roomId), eq(auditLog.entity, 'vacancy'), inArray(auditLog.action, ['created', 'changed', 'candidate_stage'])))
      .orderBy(desc(auditLog.at)),
    db
      .select()
      .from(stageHistory)
      .where(eq(stageHistory.roomId, roomId))
      .orderBy(desc(stageHistory.at)),
    followUpList(db, { now: opts.now, today, staleDays: opts.staleDays }),
    listStaleVacancies(db, today),
    extraRecruiters(db),
  ]);

  const nameOf = new Map(people.map((u) => [u.id, u.name]));
  const userName = (id: number | null | undefined) => (id == null ? null : (nameOf.get(id) ?? null));

  // --- directions -------------------------------------------------------------
  const employerById = new Map(employerRows.map((e) => [e.id, e]));
  const vacancyDirs = new Map<number, Set<string>>();
  for (const v of vacancyRows) {
    if (!v.direction) continue;
    const set = vacancyDirs.get(v.employerId) ?? new Set<string>();
    set.add(v.direction);
    vacancyDirs.set(v.employerId, set);
  }
  const employerOk = (id: number) => {
    const e = employerById.get(id);
    return Boolean(e) && employerInDirection(e!.interest, vacancyDirs.get(id), direction);
  };
  const recruitersOf = (v: { id: number; responsibleUserId: number | null }) => recruiterIdsOf(v, extra);
  const vacancyById = new Map(vacancyRows.map((v) => [v.id, v]));
  const vacancyOk = (id: number) => {
    const v = vacancyById.get(id);
    return Boolean(v) && (!direction || v!.direction === direction);
  };
  const candidateById = new Map(candidateRows.map((c) => [c.id, c]));
  const candidateOk = (id: number) => {
    const c = candidateById.get(id);
    return Boolean(c) && (!direction || candidateDirection(c!.country) === direction);
  };
  const candidateName = (id: number) => {
    const c = candidateById.get(id);
    return c ? `${c.firstName} ${c.lastName}` : `#${id}`;
  };

  const liveEmployers = employerRows.filter((e) => e.archivedAt === null && employerOk(e.id));
  const liveVacancies = vacancyRows.filter((v) => employerById.get(v.employerId)?.archivedAt == null && vacancyOk(v.id));
  // The moment a vacancy was entered, from its history.
  const createdAt = new Map<number, number>();
  for (const a of auditRows) if (a.action === 'created') createdAt.set(a.entityId, a.at);
  const liveEmployerIds = new Set(liveEmployers.map((e) => e.id));
  const liveVacancyIds = new Set(liveVacancies.map((v) => v.id));
  const activeCandidates = candidateRows.filter((c) => c.status === 'active' && candidateOk(c.id));

  // Last offer day per employer, for «waiting for an answer».
  const lastOffer = new Map<number, string>();
  for (const o of offerRows) if ((lastOffer.get(o.employerId) ?? '') < o.sentOn) lastOffer.set(o.employerId, o.sentOn);
  const waitingSince = (e: (typeof employerRows)[number]) =>
    lastOffer.get(e.id) ?? (e.statusChangedAt ? dayOf(e.statusChangedAt) : dayOf(e.createdAt));

  // --- my tasks ---------------------------------------------------------------
  const me = opts.userId;
  const mine = (responsible: number | null | undefined) => !me || responsible == null || responsible === me;
  const tasks: PanelTask[] = [];
  for (const e of liveEmployers) {
    if (!mine(e.salesUserId)) continue;
    const base = { title: e.name, responsibleName: userName(e.salesUserId), href: `/employers/${e.id}` };
    if (employerCallDue(e, today)) {
      tasks.push({ ...base, kind: 'call', detail: e.contactPhone, date: e.nextContactOn, time: e.nextContactTime, overdue: e.nextContactOn! < today });
    } else if (e.status === 'first_contact') {
      tasks.push({ ...base, kind: 'offer', detail: null, date: e.firstContactOn, time: null, overdue: false });
    } else if (employerWaitingLong(e, waitingSince(e), today)) {
      tasks.push({ ...base, kind: 'followUp', detail: null, date: waitingSince(e), time: null, overdue: true });
    }
  }
  for (const f of followUps) {
    if (!candidateOk(f.candidateId) || !mine(f.responsibleUserId)) continue;
    tasks.push({
      kind: 'candidate',
      title: f.name,
      detail: null,
      date: f.reason === 'due' ? f.nextContactOn : f.lastActivityOn,
      time: null,
      responsibleName: userName(f.responsibleUserId),
      href: `/candidates/${f.candidateId}`,
      overdue: f.reason === 'quiet' || (f.nextContactOn !== null && f.nextContactOn < today),
    });
  }
  const feedbackBefore = addDays(today, -FEEDBACK_DAYS);
  for (const p of pipelineRows) {
    if (!WAITING_FEEDBACK.includes(p.stage)) continue;
    const v = vacancyById.get(p.vacancyId);
    if (!v || !isVacancyActive(v.status) || !liveVacancyIds.has(v.id) || !recruitersOf(v).some(mine)) continue;
    const since = dayOf(p.updatedAt);
    if (since >= feedbackBefore) continue;
    tasks.push({
      kind: 'feedback',
      title: v.title,
      detail: candidateName(p.candidateId),
      date: since,
      time: null,
      responsibleName: recruitersOf(v).map(userName).filter(Boolean).join(', ') || null,
      href: `/vacancies/${v.id}`,
      overdue: true,
    });
  }
  for (const d of deadlineRows) {
    if (d.dueDate > today || !mine(d.assignedUserId)) continue;
    if (d.candidateId !== null && !candidateOk(d.candidateId)) continue;
    if (d.candidateId === null && direction) continue;
    tasks.push({
      kind: 'deadline',
      title: d.title,
      detail: d.candidateId === null ? null : candidateName(d.candidateId),
      date: d.dueDate,
      time: d.dueTime,
      responsibleName: userName(d.assignedUserId),
      href: d.candidateId === null ? '/deadlines' : `/candidates/${d.candidateId}`,
      overdue: d.dueDate < today,
    });
  }
  tasks.sort(
    (a, b) =>
      Number(b.overdue) - Number(a.overdue) ||
      (a.date ?? '9999').localeCompare(b.date ?? '9999') ||
      (a.time ?? '99').localeCompare(b.time ?? '99') ||
      a.title.localeCompare(b.title),
  );

  // --- sales ------------------------------------------------------------------
  const contactTypes = new Set(['call', 'message', 'meeting']);
  const contacted = new Set<number>();
  for (const i of interactionRows) {
    if (contactTypes.has(i.type) && inRange(dayOf(i.at)) && liveEmployerIds.has(i.employerId)) {
      contacted.add(i.employerId);
    }
  }
  const countStatus = (s: EmployerStatus) => liveEmployers.filter((e) => e.status === s).length;
  // A vacancy is «received» on its opening day (set in the form, today by default).
  const periodVacancies = liveVacancies.filter((v) => v.openedAt !== null && inRange(v.openedAt));
  const sales: SalesCounts = {
    newEmployers: countStatus('new'),
    waiting: liveEmployers.filter(employerWaiting).length,
    interested: countStatus('interested'),
    callback: countStatus('callback'),
    prospect: countStatus('prospect'),
    contacted: contacted.size,
    offersSent: offerRows.filter((o) => inRange(o.sentOn) && employerOk(o.employerId) && (!direction || !o.direction || o.direction === direction || o.direction === 'both')).length,
    vacanciesReceived: periodVacancies.length,
  };

  // --- recruiting -------------------------------------------------------------
  const active = liveVacancies.filter((v) => isVacancyActive(v.status));
  const stages = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<Stage, number>;
  for (const c of activeCandidates) stages[c.stage] += 1;
  const activeIds = new Set(activeCandidates.map((c) => c.id));
  const waitingFeedback = new Set<number>();
  const ready = new Set<number>();
  for (const p of pipelineRows) {
    if (!activeIds.has(p.candidateId)) continue;
    if (WAITING_FEEDBACK.includes(p.stage)) waitingFeedback.add(p.candidateId);
    if (p.stage === 'approved') ready.add(p.candidateId);
  }
  const recruiting: RecruitingCounts = {
    newVacancies: periodVacancies.length,
    notHanded: active.filter((v) => v.status === 'new').length,
    noResponsible: active.filter((v) => v.responsibleUserId === null).length,
    inProgress: active.filter((v) => v.status === 'in_progress').length,
    urgent: active.filter((v) => v.urgent).length,
    stages,
    waitingFeedback: waitingFeedback.size,
    ready: ready.size,
  };

  // --- deadline control -------------------------------------------------------
  const control: ControlCounts = {
    callClients: liveEmployers.filter((e) => employerCallDue(e, today)).length,
    contactCandidates: followUps.filter((f) => candidateOk(f.candidateId)).length,
    staleVacancies: stale.filter((s) => vacancyOk(s.id)).length,
    overdueTasks: deadlineRows.filter(
      (d) => d.dueDate < today && (d.candidateId === null ? !direction : candidateOk(d.candidateId)),
    ).length,
    waitingAfterOffer: liveEmployers.filter((e) => employerWaitingLong(e, waitingSince(e), today)).length,
  };

  // --- team activity ----------------------------------------------------------
  const team = new Map<number, TeamRow>();
  const row = (id: number | null) => {
    if (id == null) return null;
    let r = team.get(id);
    if (!r) {
      r = { userId: id, name: nameOf.get(id) ?? `#${id}`, calls: 0, offers: 0, newClients: 0, vacancies: 0, candidates: 0, hired: 0, openVacancies: 0, activeCandidates: 0 };
      team.set(id, r);
    }
    return r;
  };
  for (const u of people) if (u.disabledAt === null) row(u.id);
  for (const i of interactionRows) {
    if (!inRange(dayOf(i.at)) || !employerOk(i.employerId)) continue;
    const r = row(i.userId);
    if (!r) continue;
    if (i.type === 'call') r.calls += 1;
    if (i.type === 'status' && i.result === 'client') r.newClients += 1;
  }
  for (const o of offerRows) {
    if (inRange(o.sentOn) && employerOk(o.employerId)) {
      const r = row(o.userId);
      if (r) r.offers += 1;
    }
  }
  for (const v of periodVacancies) {
    const r = row(v.acceptedByUserId);
    if (r) r.vacancies += 1;
  }
  for (const h of historyRows) {
    if (h.at < sinceMs) break;
    if (h.fromStage === null || !inRange(dayOf(h.at)) || !candidateOk(h.candidateId)) continue;
    const r = row(h.userId);
    if (r) r.candidates += 1;
  }
  for (const a of auditRows) {
    if (a.at < sinceMs) break;
    if (a.action !== 'candidate_stage' || !inRange(dayOf(a.at)) || !vacancyOk(a.entityId)) continue;
    if (parseData(a.data).to === 'hired') {
      const r = row(a.userId);
      if (r) r.hired += 1;
    }
  }
  for (const v of active) {
    for (const userId of recruitersOf(v)) {
      const r = row(userId);
      if (r) r.openVacancies += 1;
    }
  }
  for (const c of activeCandidates) {
    const r = row(c.responsibleUserId);
    if (r) r.activeCandidates += 1;
  }
  const teamRows = [...team.values()]
    .filter((r) => r.calls + r.offers + r.newClients + r.vacancies + r.candidates + r.hired + r.openVacancies + r.activeCandidates > 0 || people.some((u) => u.id === r.userId && u.disabledAt === null))
    .sort((a, b) => a.name.localeCompare(b.name));

  // --- recent actions ---------------------------------------------------------
  const feed: ActivityItem[] = [];
  for (const e of employerRows) {
    if (employerOk(e.id)) {
      feed.push({ kind: 'employer_added', at: e.createdAt, userName: userName(e.salesUserId), title: e.name, detail: null, href: `/employers/${e.id}` });
    }
  }
  for (const i of interactionRows) {
    if (i.type !== 'call' || !employerOk(i.employerId)) continue;
    const e = employerById.get(i.employerId)!;
    feed.push({ kind: 'call', at: i.at, userName: userName(i.userId), title: e.name, detail: i.result || null, href: `/employers/${e.id}` });
  }
  for (const o of offerRows) {
    if (!employerOk(o.employerId)) continue;
    const e = employerById.get(o.employerId)!;
    feed.push({ kind: 'offer', at: o.createdAt, userName: userName(o.userId), title: e.name, detail: null, href: `/employers/${e.id}` });
  }
  for (const v of vacancyRows) {
    if (!vacancyOk(v.id)) continue;
    const employerName = employerById.get(v.employerId)?.name ?? null;
    feed.push({ kind: 'vacancy_received', at: createdAt.get(v.id) ?? (v.openedAt ? middayOf(v.openedAt) : 0), userName: userName(v.acceptedByUserId), title: v.title, detail: employerName, href: `/vacancies/${v.id}` });
  }
  for (const a of auditRows) {
    if (!vacancyOk(a.entityId)) continue;
    const data = parseData(a.data);
    const v = vacancyById.get(a.entityId)!;
    // Entries made before a vacancy could have several recruiters name one in `responsibleUserId`.
    const handedTo =
      a.action === 'created'
        ? idsIn(data.recruiters)
        : a.action === 'changed' && data.field === 'recruiters'
          ? idsIn(data.to).filter((id) => !idsIn(data.from).includes(id))
          : [];
    if (handedTo.length) {
      feed.push({ kind: 'vacancy_handed', at: a.at, userName: userName(a.userId), title: v.title, detail: handedTo.map(userName).filter(Boolean).join(', ') || null, href: `/vacancies/${v.id}` });
    } else if (a.action === 'created' && typeof data.responsibleUserId === 'number') {
      feed.push({ kind: 'vacancy_handed', at: a.at, userName: userName(a.userId), title: v.title, detail: userName(data.responsibleUserId), href: `/vacancies/${v.id}` });
    } else if (a.action === 'changed' && data.field === 'responsibleUserId' && typeof data.to === 'number') {
      feed.push({ kind: 'vacancy_handed', at: a.at, userName: userName(a.userId), title: v.title, detail: userName(data.to), href: `/vacancies/${v.id}` });
    } else if (a.action === 'candidate_stage' && (data.to === 'approved' || data.to === 'hired') && typeof data.candidateId === 'number') {
      feed.push({
        kind: data.to === 'approved' ? 'candidate_approved' : 'candidate_hired',
        at: a.at,
        userName: userName(a.userId),
        title: candidateName(data.candidateId),
        detail: v.title,
        href: `/candidates/${data.candidateId}`,
      });
    }
  }
  const addedBy = new Map<number, number | null>();
  for (const h of historyRows) if (h.fromStage === null) addedBy.set(h.candidateId, h.userId);
  for (const c of candidateRows) {
    if (!candidateOk(c.id)) continue;
    feed.push({
      kind: 'candidate_added',
      at: c.createdAt,
      userName: userName(addedBy.get(c.id) ?? c.responsibleUserId),
      title: `${c.firstName} ${c.lastName}`,
      detail: null,
      href: `/candidates/${c.id}`,
    });
  }
  const activity = feed.sort((a, b) => b.at - a.at).slice(0, ACTIVITY_LIMIT);

  return { range, tasks, sales, recruiting, control, team: teamRows, activity };
}
