import type { EmployerInterest, EmployerStatus, RecruitmentDirection } from '@/db/enums';
import { daysBetween } from '@/lib/dates';

/**
 * Shared rules of the main dashboard and the lists it links to, so a number on the
 * dashboard and the list behind it always count the same things.
 */

/** An offer without an answer for longer than this many days is a reminder. */
export const WAITING_AFTER_OFFER_DAYS = 7;
/** A candidate sent to the client (or at an interview) with no change for longer than this asks for feedback. */
export const FEEDBACK_DAYS = 3;

export const PANEL_PERIODS = ['today', 'week', 'month'] as const;
export type PanelPeriod = (typeof PANEL_PERIODS)[number];

/** Employer statuses after which nobody plans a contact. */
const CLOSED: readonly EmployerStatus[] = ['refused', 'paused'];
/** Offer sent, no answer yet. */
export const WAITING_STATUSES: readonly EmployerStatus[] = ['offer_sent', 'awaiting'];

/** `YYYY-MM-DD` shifted by `days` (calendar arithmetic, no time zone involved). */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Inclusive day range of a dashboard period: today, the last 7 days or the last 30 days. */
export function periodRange(period: PanelPeriod, today: string): { from: string; to: string } {
  const back = period === 'today' ? 0 : period === 'week' ? 6 : 29;
  return { from: addDays(today, -back), to: today };
}

/** Moldova is the local direction, any other country foreign. */
export function candidateDirection(country: string): RecruitmentDirection {
  return country.toUpperCase() === 'MD' ? 'local' : 'foreign';
}

/** The employer works in the direction: by its interest (`both` counts for each) or by one of its vacancies. */
export function employerInDirection(
  interest: EmployerInterest | null,
  vacancyDirections: ReadonlySet<string> | undefined,
  direction: RecruitmentDirection | undefined,
): boolean {
  return !direction || interest === direction || interest === 'both' || Boolean(vacancyDirections?.has(direction));
}

/** A planned contact with the client is today or overdue. */
export function employerCallDue(e: { status: EmployerStatus; nextContactOn: string | null }, today: string): boolean {
  return e.nextContactOn !== null && e.nextContactOn <= today && !CLOSED.includes(e.status);
}

/** Offer sent and waiting for an answer (any age). */
export function employerWaiting(e: { status: EmployerStatus }): boolean {
  return WAITING_STATUSES.includes(e.status);
}

/** Waiting for an answer longer than `WAITING_AFTER_OFFER_DAYS`, counted from the last offer (or the status change). */
export function employerWaitingLong(e: { status: EmployerStatus }, since: string | null, today: string): boolean {
  return employerWaiting(e) && since !== null && daysBetween(since, today) > WAITING_AFTER_OFFER_DAYS;
}
