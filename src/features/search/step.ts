import type { Db } from '@/db';
import type { BudgetResult } from './budget';
import { failClaim, releaseClaim, type QueueName } from './queue';

/*
 * What one call to the model comes to, and what becomes of the rows it was made for when it
 * brings no answer.
 */

/** Why a portion stopped while something may still be waiting. */
export type PortionStop =
  | 'noRequests'
  | 'noKey'
  | 'unknownModel'
  | 'disabled'
  | 'limit'
  | 'busy'
  | 'auth'
  | 'spendLimit'
  | 'refused'
  | 'failed'
  | 'unreadable';

/**
 * One call's worth of work: how many rows got their result, and whether going on makes sense.
 * `unread`: the call is paid for, and there was nothing to take from its answer.
 */
export type Step = { worked: number; stop: PortionStop | null; unread: boolean };

type Unanswered = Extract<BudgetResult<unknown>, { ok: false }>;

/** `counted`: whether the rows lose one of their tries. */
type Outcome = { counted: boolean | 'ifCharged'; stop: PortionStop | null; unread?: true };

/** A full record, so that a new reason cannot pass unnoticed. */
const OUTCOMES: Record<Unanswered['reason'], Outcome> = {
  // The adverts have nothing to do with it: they wait as they were until a person sees to the cause.
  noKey: { counted: false, stop: 'noKey' },
  unknownModel: { counted: false, stop: 'unknownModel' },
  disabled: { counted: false, stop: 'disabled' },
  limit: { counted: false, stop: 'limit' },
  auth: { counted: false, stop: 'auth' },
  spendLimit: { counted: false, stop: 'spendLimit' },
  // A try that may have been charged is counted, or the same adverts could be paid for without end.
  overloaded: { counted: 'ifCharged', stop: 'busy' },
  rateLimited: { counted: 'ifCharged', stop: 'busy' },
  network: { counted: 'ifCharged', stop: 'busy' },
  failed: { counted: true, stop: 'failed' },
  // One of the adverts may be why the service turns the request down: it must not hold the queue for good.
  refused: { counted: true, stop: 'refused' },
  // One of the adverts may be the cause. With the try counted they go in a smaller batch next time.
  refusal: { counted: true, stop: null, unread: true },
  cutOff: { counted: true, stop: null, unread: true },
  badOutput: { counted: true, stop: null, unread: true },
};

/** Gives the claimed rows back after a call that brought no answer. */
export async function giveBack(db: Db, queue: QueueName, token: string, result: Unanswered): Promise<Step> {
  const { counted, stop, unread = false } = OUTCOMES[result.reason];
  const fails = counted === 'ifCharged' ? result.spent !== 'nothing' : counted;
  await (fails ? failClaim : releaseClaim)(db, queue, token);
  return { worked: 0, stop, unread };
}
