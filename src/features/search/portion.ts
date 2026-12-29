import type { Db } from '@/db';
import type { SearchAi } from './ai/types';
import { PORTION_MS } from './const';
import { queueState, type QueueState } from './queue';
import { reviewNext } from './review';
import { screenNext } from './screen';
import type { PortionStop, Step } from './step';

/*
 * A portion moves both queues on for a short while. It goes in rounds: a few calls to the model
 * at once, and the next round sees the pairs the last one has found. Claims in the database keep
 * the calls apart, so several portions may run side by side.
 */

/** How many calls a portion keeps going at once. */
export const PORTION_WORKERS = 3;

/**
 * A portion stops after so many calls in a row that are paid for and bring nothing to take from the
 * answer. One bad advert in a batch spoils an answer or two in a row: with every try it goes in a
 * smaller batch, and the others get their answers. Six in a row are not about the adverts any more.
 */
export const UNREAD_IN_A_ROW = 6;

export type PortionReport = { screened: number; reviewed: number; stopped: PortionStop | null; queue: QueueState };

type Done = Omit<PortionReport, 'queue'>;

/** What one step adds to the portion. */
type Added = Done & Pick<Step, 'unread'>;

/** Moves the queue on for about PORTION_MS and says what is left. */
export async function runPortion(db: Db, ai: SearchAi, clock: () => number): Promise<PortionReport> {
  const started = clock();
  const done: Done = { screened: 0, reviewed: 0, stopped: null };

  const queue = await queueState(db, started);
  if (!ai.configured) return { ...done, stopped: 'noKey', queue };
  if (queue.waitingItems + queue.waitingMatches === 0) return { ...done, queue };
  if (queue.activeRequests === 0) return { ...done, stopped: 'noRequests', queue };

  let unreadInARow = 0;
  while (done.stopped === null && clock() - started < PORTION_MS) {
    const steps = await runRound(db, ai, clock);
    if (steps.length === 0) break;
    for (const { screened, reviewed, unread } of steps) {
      done.screened += screened;
      done.reviewed += reviewed;
      if (screened + reviewed > 0) unreadInARow = 0;
      else if (unread) unreadInARow += 1;
      if (unreadInARow >= UNREAD_IN_A_ROW) done.stopped = 'unreadable';
    }
    // A reason that stops a portion at once explains more than the count does.
    done.stopped = stopAfter(steps) ?? done.stopped;
  }
  return { ...done, queue: await queueState(db, clock()) };
}

/** Takes PORTION_WORKERS steps at once; the ones with nothing to take are left out. */
async function runRound(db: Db, ai: SearchAi, clock: () => number): Promise<Added[]> {
  // An error of one step waits for the others: their calls are paid for, so the answers must be saved.
  const steps = await Promise.allSettled(Array.from({ length: PORTION_WORKERS }, () => nextStep(db, ai, clock)));
  return steps.flatMap((step) => {
    if (step.status === 'rejected') throw step.reason;
    return step.value ?? [];
  });
}

/** What is already found goes before anything new; null when there is nothing to take. */
async function nextStep(db: Db, ai: SearchAi, clock: () => number): Promise<Added | null> {
  const review = await reviewNext(db, ai, clock);
  if (review) return { screened: 0, reviewed: review.worked, stopped: review.stop, unread: review.unread };
  const screen = await screenNext(db, ai, clock);
  return screen && { screened: screen.worked, reviewed: 0, stopped: screen.stop, unread: screen.unread };
}

/** Why there is to be no next round; null to go on. */
function stopAfter(steps: readonly Done[]): PortionStop | null {
  const trouble = steps.find(({ stopped }) => stopped !== null && stopped !== 'limit');
  if (trouble) return trouble.stopped;
  // Money set aside for a call comes back when it ends, so one that got through leaves some for the others.
  return steps.every(({ stopped }) => stopped === 'limit') ? 'limit' : null;
}
