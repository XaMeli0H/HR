import type { PortionReport } from './portion';
import type { QueueState } from './queue';
import type { PortionStop } from './step';

/*
 * The bar over the tabs of the search, without React: what it remembers, when it asks for the next
 * portion and what it says. A portion costs the company money, so after a reason that does not pass
 * by itself nothing is asked for until a person acts or there is more to sort.
 */

/** All that is left is held by another portion. */
export const HELD_PAUSE_MS = 10_000;

/** The service is overloaded, another portion has put aside what is left of the money, or there is no connection. */
export const LONG_PAUSE_MS = 60_000;

/** After so many portions in a row without a result the motor stops: each of them may have been paid for. */
const VAIN_IN_A_ROW = 3;

/**
 * `silent`: the service has given no answer several times in a row, being too busy or out of reach;
 * `lost`: the call has been cut off, and is repeated by itself; `offline`: that was the last time in a row.
 */
type Halt = PortionStop | 'silent' | 'lost' | 'offline';

export type QueueAction = 'stop' | 'resume' | 'tryNow' | 'checkAgain' | 'tryAgain' | 'createRequest' | 'reload';

export type QueueMotor = {
  queue: QueueState;
  /** a portion is under way */
  calling: boolean;
  /** … and is shown even if nothing is known to wait: it has taken a while, or the bar was there before it */
  slow: boolean;
  /** when to ask for the next one, in ms; a new object starts a new wait */
  next: { after: number } | null;
  /** more may wait than the numbers say: something has been added since, or a call has been cut off */
  again: boolean;
  /** portions in a row without a result */
  vain: number;
  /** by the person, for as long as the section is open */
  stopped: boolean;
  halt: Halt | null;
  /** the key of the error the server has denied the call with */
  denied: string | null;
  /** since the queue was last empty, something has been sorted */
  sorted: boolean;
  /** … and something has been reviewed in full since the findings were last shown */
  found: boolean;
};

export type QueueEvent =
  /** new numbers have come with the page */
  | { type: 'server'; queue: QueueState }
  /** work has been added, and the page is not read anew */
  | { type: 'nudge' }
  /** the wait is over, the next portion is asked for */
  | { type: 'sent' }
  | { type: 'slow' }
  | { type: 'report'; report: PortionReport }
  | { type: 'denied'; error: string }
  /** the call has not got through or has taken too long, or there is no reading its answer */
  | { type: 'lost' }
  /** the buttons; after these three the count of portions without a result goes on … */
  | { type: 'resume' | 'tryNow' | 'checkAgain' }
  /** … and after this one it starts over */
  | { type: 'tryAgain' }
  | { type: 'stop' }
  /** what had failed is back in the queue */
  | { type: 'retried'; queue: QueueState }
  /** the person has gone to see the findings */
  | { type: 'shown' };

export type QueueRow = {
  /** `doneRest`: all but what has failed */
  kind: 'running' | 'done' | 'doneRest' | 'stopped' | 'denied' | Halt;
  /** the key of the words of `denied`; the others have their own */
  error: string | null;
  warning: boolean;
  /** how many wait; null when it is not to be said */
  count: number | null;
  hint: 'whileOpen' | 'finishing' | null;
  action: QueueAction | null;
  /** whether to offer the findings */
  show: boolean;
};

export type QueueView = { row: QueueRow | null; failed: number };

export type QueueWords = {
  key: string;
  /** whether to lead the host to where the monthly limit is set */
  raiseLimit: boolean;
};

/** The states an employee can only tell the host about: the host is told what to do. */
const HOST_WORDS: ReadonlySet<QueueRow['kind']> = new Set<Halt>([
  'noKey',
  'auth',
  'spendLimit',
  'refused',
  'unknownModel',
  'limit',
  'silent',
]);

/** What the person can do about it. A full record, so that a new reason cannot pass unnoticed. */
const HALT_ACTION: Record<Halt, QueueAction | null> = {
  noRequests: 'createRequest',
  noKey: 'checkAgain',
  auth: 'checkAgain',
  spendLimit: 'checkAgain',
  refused: 'checkAgain',
  unknownModel: 'checkAgain',
  limit: 'checkAgain',
  busy: 'tryNow',
  disabled: null,
  failed: 'tryAgain',
  unreadable: 'tryAgain',
  silent: 'tryAgain',
  lost: 'tryNow',
  offline: 'tryAgain',
};

const CALM = { error: null, warning: false, count: null, hint: null, action: null, show: false } as const;
const TROUBLE = { ...CALM, warning: true } as const;

const waiting = (queue: QueueState): number => queue.waitingItems + queue.waitingMatches;
const left = (queue: QueueState): number => waiting(queue) + queue.taken;

export function startQueue(queue: QueueState): QueueMotor {
  return {
    queue,
    calling: false,
    slow: false,
    again: false,
    vain: 0,
    stopped: false,
    denied: null,
    sorted: false,
    found: false,
    ...begin(queue),
  };
}

export function nextQueue(state: QueueMotor, event: QueueEvent): QueueMotor {
  switch (event.type) {
    case 'server':
      return renumbered(state, event.queue);
    case 'nudge':
      if (state.calling || state.stopped) return { ...state, again: true };
      return isLongPause(state) ? state : goOn(state);
    case 'sent':
      // The timer may go off just after the plan has been dropped.
      if (!state.next) return state;
      return { ...state, calling: true, slow: state.again, next: null, again: false, halt: null, denied: null };
    case 'slow':
      return { ...state, slow: state.calling };
    case 'report':
      return answered(state, event.report);
    case 'denied':
      if (event.error === 'search.errors.disabled') return { ...ended(state), halt: 'disabled' };
      // The server has failed: reading the page anew would only wipe what is typed on it.
      if (event.error === 'common.errors.unknown') return { ...ended(state), again: true, halt: 'failed' };
      return { ...ended(state), denied: event.error };
    case 'lost':
      return cutOff(state);
    case 'resume':
    case 'tryNow':
    case 'checkAgain':
      return goOn(state);
    case 'tryAgain':
      return goOn({ ...state, vain: 0 });
    case 'stop':
      return { ...state, stopped: true, slow: state.calling, next: null, halt: null };
    case 'retried':
      return goOn({ ...state, queue: event.queue, vain: 0, again: state.calling });
    case 'shown':
      return { ...state, sorted: state.sorted && left(state.queue) > 0, found: false };
  }
}

/** null when there is nothing to say, and so no bar */
export function queueView(state: QueueMotor): QueueView | null {
  const row = queueRow(state);
  const { failed } = state.queue;
  return row || failed > 0 ? { row, failed } : null;
}

/** What the row says, and to whom. */
export function queueWords({ kind, error }: Pick<QueueRow, 'kind' | 'error'>, isHost: boolean): QueueWords {
  if (error) return { key: error, raiseLimit: false };
  const own = isHost && HOST_WORDS.has(kind);
  return { key: `search.queue.${own ? 'hostState' : 'state'}.${kind}`, raiseLimit: own && kind === 'limit' };
}

/** What has come from the server. An answer of another shape is as good as none. */
export function readAnswer(body: unknown): QueueEvent {
  if (isRecord(body)) {
    if (body.ok === true && isReport(body.data)) return { type: 'report', report: body.data };
    if (body.ok === false && typeof body.error === 'string') return { type: 'denied', error: body.error };
  }
  return { type: 'lost' };
}

/** What follows from the numbers alone. */
function begin(queue: QueueState): Pick<QueueMotor, 'halt' | 'next'> {
  if (left(queue) === 0) return { halt: null, next: null };
  // A portion would say the same, but by then the bar would have promised to sort.
  if (waiting(queue) > 0 && queue.activeRequests === 0) return { halt: 'noRequests', next: null };
  return { halt: null, next: { after: 0 } };
}

function goOn(state: QueueMotor): QueueMotor {
  return { ...state, stopped: false, halt: null, denied: null, next: state.calling ? null : { after: 0 } };
}

const ended = (state: QueueMotor): QueueMotor => ({ ...state, calling: false, slow: false });

/** … that news do not cut short; after a call that has been cut off they mean that the connection is back. */
const isLongPause = (state: QueueMotor): boolean => state.next?.after === LONG_PAUSE_MS && state.halt !== 'lost';

/** The server finishes the portion all the same, so it is not known any more how many are left. */
function cutOff(state: QueueMotor): QueueMotor {
  // The time for the call may run out just after its answer has come.
  if (!state.calling) return state;
  const vain = state.vain + 1;
  const known: QueueMotor = { ...ended(state), vain, again: true };
  if (state.stopped) return known;
  if (vain >= VAIN_IN_A_ROW) return { ...known, halt: 'offline' };
  return { ...known, halt: 'lost', next: { after: LONG_PAUSE_MS } };
}

function renumbered(state: QueueMotor, queue: QueueState): QueueMotor {
  const anew = left(queue) === 0 || left(state.queue) === 0;
  // The page has come through and has been let in, so whatever kept a portion out is over.
  const over = state.halt === 'disabled' || state.halt === 'lost' || state.halt === 'offline';
  const known: QueueMotor = {
    ...state,
    queue,
    // These numbers know of all that was remembered; the portion under way may not know of them.
    again: state.calling && waiting(queue) > 0,
    halt: over ? null : state.halt,
    denied: null,
    sorted: state.sorted && !anew,
    found: state.found && !anew,
  };

  if (state.calling) return known;
  if (left(queue) === 0) return { ...known, halt: null, next: null };
  if (state.stopped || isLongPause(state)) return known;
  // The page is read anew for reasons of its own too: that alone is not worth another paid call.
  const more = left(queue) > left(state.queue) || queue.activeRequests > state.queue.activeRequests;
  return known.halt && !more ? known : { ...known, ...begin(queue) };
}

function answered(state: QueueMotor, report: PortionReport): QueueMotor {
  const { queue, stopped: reason } = report;
  const worked = report.screened + report.reviewed > 0;
  const inVain = !worked && (reason === 'busy' || (reason === null && waiting(queue) > 0));
  const vain = worked ? 0 : state.vain + (inVain ? 1 : 0);
  // Another tab may have sorted the rest. Adverts that have all failed are not sorted.
  const emptied = left(state.queue) > 0 && left(queue) === 0 && queue.failed <= state.queue.failed;
  const known: QueueMotor = {
    ...ended(state),
    queue,
    vain,
    sorted: state.sorted || worked || emptied,
    found: state.found || report.reviewed > 0,
  };

  if (reason === 'disabled') return { ...known, halt: reason };
  if (state.stopped || (left(queue) === 0 && !state.again)) return known;
  // With no request to sort for it is not the AI that is to blame: that is said below.
  if (inVain && vain >= VAIN_IN_A_ROW && (reason === 'busy' || queue.activeRequests > 0)) {
    return { ...known, halt: reason === 'busy' ? 'silent' : 'unreadable' };
  }
  if (state.again && (reason === null || reason === 'noRequests')) return { ...known, again: false, next: { after: 0 } };
  if (reason === 'busy') return { ...known, halt: reason, next: { after: LONG_PAUSE_MS } };
  if (reason === 'limit' && queue.taken > 0) return { ...known, next: { after: LONG_PAUSE_MS } };
  if (reason) return { ...known, halt: reason };
  if (waiting(queue) === 0) return { ...known, next: { after: HELD_PAUSE_MS } };
  return { ...known, ...begin(queue) };
}

function queueRow(state: QueueMotor): QueueRow | null {
  const { calling, halt, denied, again, found: show } = state;
  const count = left(state.queue) || null;
  // With nothing known to wait the call may be for nothing, and a quick one is not worth a flash of the bar.
  const underWay = calling && (count !== null || state.slow);

  if (denied) return { ...TROUBLE, kind: 'denied', error: denied, action: 'reload' };
  if (halt === 'disabled') return { ...TROUBLE, kind: halt, action: HALT_ACTION[halt] };
  if (state.stopped && (count !== null || underWay || again)) {
    return { ...CALM, kind: 'stopped', count, hint: calling ? 'finishing' : null, action: 'resume', show };
  }
  if (halt) {
    return { ...TROUBLE, kind: halt, count: halt === 'noRequests' ? count : null, action: HALT_ACTION[halt], show };
  }
  if (underWay || (state.next && (count !== null || again))) {
    return { ...CALM, kind: 'running', count, hint: 'whileOpen', action: 'stop', show };
  }
  if (!state.sorted || count !== null) return null;
  return { ...CALM, kind: state.queue.failed > 0 ? 'doneRest' : 'done', show: true };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

function isReport(value: unknown): value is PortionReport {
  if (!isRecord(value)) return false;
  const { screened, reviewed, stopped, queue } = value;
  if (!isRecord(queue)) return false;
  const { waitingItems, waitingMatches, taken, failed, activeRequests } = queue;
  const numbers = [screened, reviewed, waitingItems, waitingMatches, taken, failed, activeRequests];
  const knownReason = stopped === null || (typeof stopped === 'string' && Object.hasOwn(HALT_ACTION, stopped));
  return knownReason && numbers.every((number) => Number.isInteger(number));
}
