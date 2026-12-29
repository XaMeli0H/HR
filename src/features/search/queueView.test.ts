import { describe, expect, it } from 'vitest';
import { LOCALES } from '@/i18n/config';
import { loadMessages } from '@/i18n/messages';
import type { PortionReport } from './portion';
import type { QueueState } from './queue';
import {
  HELD_PAUSE_MS,
  LONG_PAUSE_MS,
  nextQueue,
  queueView,
  queueWords,
  readAnswer,
  startQueue,
  type QueueEvent,
  type QueueMotor,
  type QueueRow,
} from './queueView';

type Left = Partial<QueueState>;
type Done = Partial<Omit<PortionReport, 'queue'>>;

const queue = (set: Left = {}): QueueState => ({
  waitingItems: 0,
  waitingMatches: 0,
  taken: 0,
  failed: 0,
  activeRequests: 1,
  ...set,
});

const SOME: Left = { waitingItems: 5 };
const HELD: Left = { taken: 5 };

const SENT: QueueEvent = { type: 'sent' };
const STOP: QueueEvent = { type: 'stop' };
const RESUME: QueueEvent = { type: 'resume' };
const TRY_AGAIN: QueueEvent = { type: 'tryAgain' };
const NUDGE: QueueEvent = { type: 'nudge' };
const SLOW: QueueEvent = { type: 'slow' };
const LOST: QueueEvent = { type: 'lost' };
const SHOWN: QueueEvent = { type: 'shown' };
const server = (set: Left): QueueEvent => ({ type: 'server', queue: queue(set) });
const report = (done: Done, left: Left = SOME): QueueEvent => ({
  type: 'report',
  report: { screened: 0, reviewed: 0, stopped: null, ...done, queue: queue(left) },
});

const EMPTY_HANDED = report({});
const BUSY = report({ stopped: 'busy' });
const WORKED = report({ screened: 2 });

const play = (state: QueueMotor, ...events: QueueEvent[]): QueueMotor => events.reduce(nextQueue, state);
const start = (left: Left = SOME): QueueMotor => startQueue(queue(left));

/** Asks for a portion as many times as there are answers. */
const answered = (state: QueueMotor, ...answers: QueueEvent[]): QueueMotor =>
  answers.reduce((before, answer) => play(before, SENT, answer), state);

const row = (state: QueueMotor): QueueRow | null => queueView(state)?.row ?? null;

const AT_ONCE = { after: 0 };
const IN_TEN_SECONDS = { after: HELD_PAUSE_MS };
const IN_A_MINUTE = { after: LONG_PAUSE_MS };

describe('what the bar says and offers', () => {
  const CALM = { error: null, warning: false, count: null, hint: null, action: null, show: false };
  const TROUBLE = { ...CALM, warning: true };

  it('running: how many wait, whoever holds them, and how to stop', () => {
    const state = play(start({ waitingItems: 3, waitingMatches: 4, taken: 2 }), SENT);
    expect(row(state)).toEqual({ ...CALM, kind: 'running', count: 9, hint: 'whileOpen', action: 'stop' });
  });

  it('running: offers the findings as soon as something has been reviewed in full', () => {
    const screened = answered(start(), report({ screened: 5 }));
    expect(row(screened)).toMatchObject({ kind: 'running', show: false });
    const reviewed = answered(screened, report({ reviewed: 1 }));
    expect(row(reviewed)).toMatchObject({ kind: 'running', show: true });
    // … and goes on offering them while nothing new is found.
    expect(row(answered(reviewed, report({ screened: 1 })))).toMatchObject({ kind: 'running', show: true });
  });

  it('done: everything has been sorted, here are the findings', () => {
    const state = answered(start(), report({ screened: 5 }, {}));
    expect(row(state)).toEqual({ ...CALM, kind: 'done', show: true });
    expect(state.next).toBeNull();
  });

  it('stopped by the person: how many wait, and how to go on', () => {
    const state = play(start(), STOP);
    expect(row(state)).toEqual({ ...CALM, kind: 'stopped', count: 5, action: 'resume' });
    expect(state.next).toBeNull();
  });

  it('noRequests: how many wait, and where to create a request', () => {
    const state = answered(start(), report({ stopped: 'noRequests' }, { waitingItems: 7, activeRequests: 0 }));
    expect(row(state)).toEqual({ ...TROUBLE, kind: 'noRequests', count: 7, action: 'createRequest' });
    expect(state.next).toBeNull();
  });

  it.each([
    { stopped: 'noKey', action: 'checkAgain' },
    { stopped: 'auth', action: 'checkAgain' },
    { stopped: 'spendLimit', action: 'checkAgain' },
    { stopped: 'refused', action: 'checkAgain' },
    { stopped: 'unknownModel', action: 'checkAgain' },
    { stopped: 'limit', action: 'checkAgain' },
    { stopped: 'disabled', action: null },
    { stopped: 'failed', action: 'tryAgain' },
    { stopped: 'unreadable', action: 'tryAgain' },
  ] as const)('$stopped: says so, offers $action and does not go on by itself', ({ stopped, action }) => {
    const state = answered(start(), report({ stopped }));
    expect(row(state)).toEqual({ ...TROUBLE, kind: stopped, action });
    expect(state.next).toBeNull();
  });

  it('refused: «check again» asks for a portion at once', () => {
    const state = answered(start(), report({ stopped: 'refused' }));
    expect(play(state, { type: 'checkAgain' }).next).toEqual(AT_ONCE);
  });

  it('limit while another portion holds the money: goes on as usual, with a try in a minute', () => {
    const state = answered(start(), report({ stopped: 'limit' }, { waitingItems: 4, taken: 1 }));
    expect(row(state)).toEqual({ ...CALM, kind: 'running', count: 5, hint: 'whileOpen', action: 'stop' });
    expect(state.next).toEqual(IN_A_MINUTE);
  });

  it('busy: goes on by itself in a minute, or now if asked', () => {
    const state = answered(start(), BUSY);
    expect(row(state)).toEqual({ ...TROUBLE, kind: 'busy', action: 'tryNow' });
    expect(state.next).toEqual(IN_A_MINUTE);
    expect(row(play(state, SENT))).toMatchObject({ kind: 'running', count: 5 });
  });

  it('lost: goes on by itself in a minute, or now if asked', () => {
    const state = answered(start(), LOST);
    expect(row(state)).toEqual({ ...TROUBLE, kind: 'lost', action: 'tryNow' });
    expect(state.next).toEqual(IN_A_MINUTE);
    expect(row(play(state, SENT))).toMatchObject({ kind: 'running', count: 5 });
  });

  it('the server has failed: may be asked again without reading the page anew', () => {
    const state = answered(start(), { type: 'denied', error: 'common.errors.unknown' });
    expect(row(state)).toEqual({ ...TROUBLE, kind: 'failed', action: 'tryAgain' });
    expect(state.next).toBeNull();
    expect(row(play(state, TRY_AGAIN))).toMatchObject({ kind: 'running' });
  });

  it('denied by the server: its own words, and only the page can be read anew', () => {
    const state = answered(start(), { type: 'denied', error: 'rooms.errors.switched' });
    expect(row(state)).toEqual({ ...TROUBLE, kind: 'denied', error: 'rooms.errors.switched', action: 'reload' });
    expect(state.next).toBeNull();
  });

  it('denied because the search has been turned off: the row of its own', () => {
    const state = answered(start(), { type: 'denied', error: 'search.errors.disabled' });
    expect(row(state)).toEqual({ ...TROUBLE, kind: 'disabled' });
    expect(state.next).toBeNull();
  });

  it('counts what has failed in any state, and with an empty queue shows nothing else', () => {
    expect(queueView(start({ failed: 3 }))).toEqual({ row: null, failed: 3 });
    expect(queueView(start({ ...SOME, failed: 3 }))).toMatchObject({ row: { kind: 'running', count: 5 }, failed: 3 });
    const done = answered(start(), report({ screened: 4 }, { failed: 1 }));
    expect(queueView(done)).toMatchObject({ row: { kind: 'doneRest' }, failed: 1 });
  });

  it('doneRest: what has failed is not sorted, so not everything is', () => {
    const state = answered(start(), report({ screened: 4 }, { failed: 1 }));
    expect(row(state)).toEqual({ ...CALM, kind: 'doneRest', show: true });
    expect(queueView(play(state, SHOWN))).toEqual({ row: null, failed: 1 });
  });

  it('offers what has been found before the motor stood, for as long as the person has not seen it', () => {
    const reviewed = answered(start(), report({ reviewed: 1 }));
    const standing = [
      play(reviewed, STOP),
      answered(reviewed, report({ stopped: 'noRequests' }, { ...SOME, activeRequests: 0 })),
      answered(reviewed, report({ stopped: 'limit' })),
      answered(reviewed, report({ stopped: 'failed' })),
      answered(reviewed, BUSY),
      answered(reviewed, LOST),
    ];
    expect(standing.map((state) => row(state)?.kind)).toEqual(['stopped', 'noRequests', 'limit', 'failed', 'busy', 'lost']);
    for (const state of standing) {
      const said = row(state);
      expect(said, said?.kind).toMatchObject({ show: true });
      expect(row(play(state, SHOWN)), said?.kind).toEqual({ ...said, show: false });
    }
    // The page behind these two is of no use as it is.
    expect(row(answered(reviewed, report({ stopped: 'disabled' })))).toMatchObject({ kind: 'disabled', show: false });
    const denied = answered(reviewed, { type: 'denied', error: 'rooms.errors.switched' });
    expect(row(denied)).toMatchObject({ kind: 'denied', show: false });
  });

  it('does not say that all is sorted when all of it has failed', () => {
    expect(queueView(answered(start(), report({}, { failed: 5 })))).toEqual({ row: null, failed: 5 });
  });

  it('has words for every state, hint and button in every language', async () => {
    // Full records, so that a new one cannot be left without its words.
    const kinds: Record<Exclude<QueueRow['kind'], 'denied'>, true> = {
      running: true,
      done: true,
      doneRest: true,
      stopped: true,
      noRequests: true,
      noKey: true,
      auth: true,
      spendLimit: true,
      refused: true,
      unknownModel: true,
      limit: true,
      busy: true,
      disabled: true,
      failed: true,
      unreadable: true,
      silent: true,
      lost: true,
      offline: true,
    };
    const hints: Record<NonNullable<QueueRow['hint']>, true> = { whileOpen: true, finishing: true };
    const actions: Record<NonNullable<QueueRow['action']>, true> = {
      stop: true,
      resume: true,
      tryNow: true,
      checkAgain: true,
      tryAgain: true,
      createRequest: true,
      reload: true,
    };
    for (const locale of LOCALES) {
      const { search } = await loadMessages(locale);
      const text = expect.stringMatching(/\S/);
      const worded = (names: object) => Object.fromEntries(Object.keys(names).map((name) => [name, text]));
      expect(search.queue, locale).toMatchObject({
        state: worded(kinds),
        hint: worded(hints),
        action: worded(actions),
      });
    }
  });
});

describe('whose words the bar says', () => {
  // A full record, so that a new state cannot be left undecided: true where the host is told otherwise.
  const OWN: Record<Exclude<QueueRow['kind'], 'denied'>, boolean> = {
    running: false,
    done: false,
    doneRest: false,
    stopped: false,
    noRequests: false,
    noKey: true,
    auth: true,
    spendLimit: true,
    refused: true,
    unknownModel: true,
    limit: true,
    busy: false,
    disabled: false,
    failed: false,
    unreadable: false,
    silent: true,
    lost: false,
    offline: false,
  };
  const kinds = Object.keys(OWN) as (keyof typeof OWN)[];

  it.each(kinds)('%s: an employee and the host', (kind) => {
    const said = { kind, error: null };
    expect(queueWords(said, false)).toEqual({ key: `search.queue.state.${kind}`, raiseLimit: false });
    expect(queueWords(said, true)).toEqual({
      key: `search.queue.${OWN[kind] ? 'hostState' : 'state'}.${kind}`,
      raiseLimit: kind === 'limit',
    });
  });

  it.each([false, true])('denied: the words of the server, host or not (%s)', (isHost) => {
    const said = { kind: 'denied', error: 'rooms.errors.switched' } as const;
    expect(queueWords(said, isHost)).toEqual({ key: 'rooms.errors.switched', raiseLimit: false });
  });

  it('has words for the host in every language, and the link to raise the limit', async () => {
    const text = expect.stringMatching(/\S/);
    const own = Object.fromEntries(kinds.filter((kind) => OWN[kind]).map((kind) => [kind, text]));
    for (const locale of LOCALES) {
      const { search } = await loadMessages(locale);
      expect(search.queue, locale).toMatchObject({ hostState: own, action: { raiseLimit: text } });
    }
  });

  it('tells the host in Russian what to do', async () => {
    const { search } = await loadMessages('ru');
    expect(search.queue).toMatchObject({
      state: {
        busy: 'Сервис ИИ сейчас не отвечает. Продолжим сами через минуту',
        silent:
          'Сервис ИИ несколько раз подряд не ответил. Разбор остановлен, чтобы не тратить деньги впустую — объявления никуда не делись. Сообщите хосту: причина записана в журнале сервера',
      },
      hostState: {
        silent:
          'Сервис ИИ несколько раз подряд не ответил. Разбор остановлен, чтобы не тратить деньги впустую — объявления никуда не делись. Причина — в журнале сервера, строка «search: ai call failed». Возможно, у сервера нет выхода в интернет',
        noKey:
          'Разбор не начат: к программе не подключён ключ ИИ. Добавьте ключ в переменные окружения сервера: ANTHROPIC_API_KEY',
        auth: 'Разбор остановлен: сервис ИИ не принял ключ. Проверьте ключ: переменная окружения ANTHROPIC_API_KEY',
        spendLimit:
          'Разбор остановлен: на счёте сервиса ИИ кончились деньги или достигнут его предел. Пополните счёт или поднимите предел в личном кабинете Anthropic',
        refused:
          'Разбор остановлен: сервис ИИ отклонил обращение. Причина — в журнале сервера, строка «search: ai call failed». Возможно, на счёте Anthropic кончились деньги',
        unknownModel: 'Разбор остановлен: программа не знает расценок модели ИИ. Сообщите разработчику',
        limit: 'Разбор остановлен: остатка месячного предела не хватает на следующее обращение к ИИ.',
      },
      action: { raiseLimit: 'Поднять предел' },
    });
  });
});

describe('the motor', () => {
  it('stands while the queue is empty, and there is no bar', () => {
    const state = start({});
    expect(state.next).toBeNull();
    expect(queueView(state)).toBeNull();
  });

  it.each([{ waitingItems: 1 }, { waitingMatches: 1 }, { taken: 1 }])('starts at once with %o', (left) => {
    const state = start(left);
    expect(state.next).toEqual(AT_ONCE);
    expect(row(state)).toMatchObject({ kind: 'running', count: 1 });
  });

  it('does not promise to sort what no request is there for', () => {
    const state = start({ waitingItems: 7, activeRequests: 0 });
    expect(state.next).toBeNull();
    expect(row(state)).toMatchObject({ kind: 'noRequests', count: 7 });
  });

  it('goes portion by portion until everything is sorted', () => {
    let state = answered(start(), report({ screened: 5 }, { waitingMatches: 3 }));
    expect(state.next).toEqual(AT_ONCE);
    expect(row(state)).toMatchObject({ kind: 'running', count: 3 });
    state = answered(state, report({ reviewed: 3 }, {}));
    expect(state.next).toBeNull();
    expect(row(state)).toMatchObject({ kind: 'done', show: true });
  });

  it('waits ten seconds when another portion holds all that is left', () => {
    expect(answered(start(), report({}, HELD)).next).toEqual(IN_TEN_SECONDS);
    expect(answered(start(), report({ screened: 1 }, HELD)).next).toEqual(IN_TEN_SECONDS);
    expect(row(answered(start(), report({}, HELD)))).toMatchObject({ kind: 'running', count: 5 });
  });

  it('is done when another tab has sorted the rest', () => {
    expect(row(answered(start(), report({}, HELD), report({}, {})))).toMatchObject({ kind: 'done' });
  });

  it('asks for nothing while a portion is under way, whatever happens meanwhile', () => {
    const asked = play(start(), SENT);
    expect(asked.next).toBeNull();
    for (const event of [server({ waitingItems: 9 }), NUDGE, STOP, RESUME, TRY_AGAIN, { type: 'slow' } as const]) {
      expect(play(asked, event), event.type).toMatchObject({ calling: true, next: null });
    }
  });

  it('is not started by a timer that goes off after the plan has been dropped', () => {
    for (const state of [start({}), play(start(), STOP), answered(start(), report({ stopped: 'auth' }))]) {
      expect(play(state, SENT)).toBe(state);
    }
  });

  it('plans every portion anew, so that two answers in a row never look the same', () => {
    const first = answered(start(), WORKED);
    const second = answered(first, WORKED);
    expect(second.next).toEqual(first.next);
    expect(second.next).not.toBe(first.next);
  });

  it('says nothing about a reason once nothing waits', () => {
    const state = answered(start(), report({ stopped: 'noKey' }, {}));
    expect(state.next).toBeNull();
    expect(row(state)).not.toMatchObject({ kind: 'noKey' });
  });

  it('is gone after the person has gone to see the findings', () => {
    const done = answered(start(), report({ reviewed: 5 }, {}));
    expect(queueView(play(done, { type: 'shown' }))).toBeNull();
    // While the sorting goes on, only the button goes: it is back with the next finding.
    const running = play(answered(start(), report({ reviewed: 1 })), { type: 'shown' });
    expect(row(running)).toMatchObject({ kind: 'running', show: false });
    expect(row(answered(running, report({ reviewed: 1 })))).toMatchObject({ kind: 'running', show: true });
  });
});

describe('stopped by the person', () => {
  it('answers at once in the middle of a portion, and says that the portion is being finished', () => {
    const state = play(start(), SENT, STOP);
    expect(row(state)).toMatchObject({ kind: 'stopped', count: 5, hint: 'finishing', action: 'resume' });
  });

  it('takes the numbers of the portion under way and asks for no other', () => {
    const state = play(start(), SENT, STOP, report({ screened: 2 }, { waitingItems: 3 }));
    expect(state.next).toBeNull();
    expect(row(state)).toMatchObject({ kind: 'stopped', count: 3, hint: null, action: 'resume' });
  });

  it('goes on when asked, and does not double the portion that is still under way', () => {
    expect(play(start(), STOP, RESUME).next).toEqual(AT_ONCE);
    const state = play(start(), SENT, STOP, RESUME);
    expect(state).toMatchObject({ calling: true, next: null });
    expect(row(state)).toMatchObject({ kind: 'running' });
    expect(play(state, WORKED).next).toEqual(AT_ONCE);
  });

  it('stays stopped when the page brings new numbers', () => {
    const state = play(start(), STOP, server({ waitingItems: 8 }));
    expect(state.next).toBeNull();
    expect(row(state)).toMatchObject({ kind: 'stopped', count: 8 });
  });

  it('stays stopped on a nudge, and for as long as the section is open', () => {
    expect(play(start(), STOP, NUDGE).next).toBeNull();
    const emptied = play(start(), SENT, STOP, report({ screened: 5 }, {}));
    expect(row(emptied)).toMatchObject({ kind: 'done' });
    expect(row(play(emptied, server(SOME)))).toMatchObject({ kind: 'stopped', count: 5 });
  });

  // The answer empties the queue, but its numbers do not know what has been added since.
  const EMPTIED = report({ screened: 5 }, {});
  const ADDED: [string, QueueEvent[]][] = [
    ['after the last answer', [SENT, STOP, EMPTIED, NUDGE]],
    ['after the findings have been shown', [SENT, STOP, EMPTIED, SHOWN, NUDGE]],
    ['during the portion, before the stop', [SENT, NUDGE, STOP, EMPTIED]],
    ['during the portion, after the stop', [SENT, STOP, NUDGE, EMPTIED]],
  ];

  it.each(ADDED)('remembers what has been added %s, and offers to go on', (_when, events) => {
    const state = play(start(), ...events);
    expect(state.next).toBeNull();
    expect(row(state)).toMatchObject({ kind: 'stopped', count: null, hint: null, action: 'resume' });
    // The bar does not go for the second in which it is not yet known whether the call takes a while.
    const resumed = play(state, RESUME);
    expect(resumed.next).toEqual(AT_ONCE);
    expect(row(resumed)).toMatchObject({ kind: 'running', count: null });
    expect(row(play(resumed, SENT))).toMatchObject({ kind: 'running', count: null });
    expect(answered(resumed, report({ screened: 1 }, {})).next).toBeNull();
  });

  it.each(ADDED)('forgets what has been added %s once the page brings newer numbers', (_when, events) => {
    const state = play(start(), ...events);
    expect(queueView(play(state, server({})))).toBeNull();
    expect(row(play(state, server({ waitingItems: 1 })))).toMatchObject({ kind: 'stopped', count: 1 });
  });
});

describe('new numbers from the page', () => {
  it('start the motor, and what was done before is not said to be done now', () => {
    const state = play(start({}), server(SOME));
    expect(state.next).toEqual(AT_ONCE);
    const again = play(answered(start(), report({ reviewed: 5 }, {})), server(SOME));
    expect(row(again)).toMatchObject({ kind: 'running', count: 5, show: false });
  });

  it('cut short the wait for another portion', () => {
    const waiting = answered(start(), report({}, HELD));
    expect(play(waiting, server({ ...HELD, waitingItems: 1 })).next).toEqual(AT_ONCE);
  });

  it('during a portion give exactly one more after it, even if its answer is older than they are', () => {
    const state = play(start({}), NUDGE, SENT, server(SOME), report({}, {}));
    expect(state.next).toEqual(AT_ONCE);
    expect(play(state, SENT, report({}, {})).next).toBeNull();
  });

  it('take a new request for a way out, but not an answer from before it', () => {
    const none = start({ waitingItems: 5, activeRequests: 0 });
    expect(play(none, server({ waitingItems: 5, activeRequests: 1 })).next).toEqual(AT_ONCE);
    const late = play(start(), SENT, server(SOME), report({ stopped: 'noRequests' }, { ...SOME, activeRequests: 0 }));
    expect(late.next).toEqual(AT_ONCE);
  });

  it.each(['auth', 'spendLimit', 'refused', 'failed', 'limit', 'unreadable'] as const)(
    'after %s wake the motor when there is more to do, and spend nothing when there is not',
    (stopped) => {
      const state = answered(start(), report({ stopped }));
      const same = play(state, server(SOME));
      expect(same.next).toBeNull();
      expect(row(same)).toMatchObject({ kind: stopped });
      expect(play(state, server({ waitingItems: 6 })).next).toEqual(AT_ONCE);
    },
  );

  it('do not hurry a service that is overloaded, nor start its minute over', () => {
    const state = answered(start(), BUSY);
    const after = play(state, server({ waitingItems: 9 }));
    expect(after.next).toBe(state.next);
    expect(row(after)).toMatchObject({ kind: 'busy' });
  });

  it('prove that the page is let in again', () => {
    const denied = answered(start(), { type: 'denied', error: 'common.errors.unauthorized' });
    expect(play(denied, server(SOME)).next).toEqual(AT_ONCE);
    const off = answered(start(), report({ stopped: 'disabled' }));
    expect(play(off, server(SOME)).next).toEqual(AT_ONCE);
  });

  it('hide the bar when nothing waits any more', () => {
    for (const before of [BUSY, report({ stopped: 'auth' }), WORKED, { type: 'lost' } as const]) {
      const state = play(answered(start(), before), server({}));
      expect(state.next).toBeNull();
      expect(queueView(state)).toBeNull();
    }
  });
});

describe('a nudge', () => {
  it('starts a portion from behind the scenes', () => {
    const state = play(start({}), NUDGE);
    expect(state.next).toEqual(AT_ONCE);
    expect(queueView(state)).toBeNull();
  });

  it('shows the bar only when the call takes a while: it may have been for nothing', () => {
    const asked = play(start({}), NUDGE, SENT);
    expect(queueView(asked)).toBeNull();
    const slow = play(asked, { type: 'slow' });
    expect(row(slow)).toMatchObject({ kind: 'running', count: null, action: 'stop' });
    expect(queueView(play(slow, report({}, {})))).toBeNull();
    expect(row(play(slow, report({ reviewed: 1 }, {})))).toMatchObject({ kind: 'done' });
  });

  it('during a portion gives exactly one more, however many there were', () => {
    const state = play(start(), SENT, NUDGE, NUDGE, report({ screened: 5 }, {}));
    expect(state.next).toEqual(AT_ONCE);
    expect(play(state, SENT, report({}, {})).next).toBeNull();
  });

  it('does not repeat by itself what the portion has just stopped at', () => {
    expect(play(start(), SENT, NUDGE, report({ stopped: 'auth' })).next).toBeNull();
  });

  it('starts what stood for a reason, but does not hurry an overloaded service', () => {
    expect(play(answered(start(), report({ stopped: 'limit' })), NUDGE).next).toEqual(AT_ONCE);
    const busy = answered(start(), BUSY);
    expect(play(busy, NUDGE).next).toBe(busy.next);
  });
});

describe('portions without a result', () => {
  const kind = (...answers: QueueEvent[]) => row(answered(start(), ...answers))?.kind;

  it('stop the motor at the third in a row', () => {
    expect(answered(start(), EMPTY_HANDED, EMPTY_HANDED).next).toEqual(AT_ONCE);
    const state = answered(start(), EMPTY_HANDED, EMPTY_HANDED, EMPTY_HANDED);
    expect(state.next).toBeNull();
    expect(row(state)).toMatchObject({ kind: 'unreadable', action: 'tryAgain' });
  });

  it('are counted from the start after any that brought something', () => {
    const state = answered(start(), EMPTY_HANDED, EMPTY_HANDED, WORKED, EMPTY_HANDED, EMPTY_HANDED);
    expect(state.next).toEqual(AT_ONCE);
    expect(row(state)).toMatchObject({ kind: 'running' });
  });

  it('are not the ones that found everything held by another tab', () => {
    const held = Array.from({ length: 10 }, () => report({}, HELD));
    const state = answered(start(), ...held);
    expect(state.next).toEqual(IN_TEN_SECONDS);
    expect(row(state)).toMatchObject({ kind: 'running' });
    // They do not start the count over either.
    expect(kind(EMPTY_HANDED, EMPTY_HANDED, ...held, EMPTY_HANDED)).toBe('unreadable');
  });

  it('may be the ones the service was too busy for: the third says that it does not answer', () => {
    const state = answered(start(), BUSY, BUSY, BUSY);
    expect(state.next).toBeNull();
    expect(row(state)).toMatchObject({ kind: 'silent', warning: true, action: 'tryAgain' });
  });

  it('are one count of both sorts, and the last one names the reason', () => {
    expect(kind(BUSY, EMPTY_HANDED, BUSY)).toBe('silent');
    expect(kind(BUSY, BUSY, EMPTY_HANDED)).toBe('unreadable');
  });

  it('are counted from the start even when the one that brought something ended busy', () => {
    expect(kind(BUSY, BUSY, WORKED, BUSY)).toBe('busy');
    const workedThenBusy = report({ screened: 1, stopped: 'busy' });
    expect(kind(BUSY, BUSY, workedThenBusy)).toBe('busy');
    expect(kind(BUSY, BUSY, workedThenBusy, BUSY, BUSY)).toBe('busy');
  });

  it('are not forgotten when the person says «now», «go on» or «check again»', () => {
    const twice = answered(start(), BUSY, BUSY);
    for (const type of ['tryNow', 'resume', 'checkAgain'] as const) {
      const state = play(twice, { type });
      expect(state.next, type).toEqual(AT_ONCE);
      expect(row(answered(state, BUSY)), type).toMatchObject({ kind: 'silent' });
    }
    expect(row(answered(play(twice, SENT, STOP, BUSY, RESUME), BUSY))).toMatchObject({ kind: 'silent' });
  });

  it('are forgotten when the person says «try again»', () => {
    const state = play(answered(start(), BUSY, BUSY, BUSY), TRY_AGAIN);
    expect(state.next).toEqual(AT_ONCE);
    expect(row(state)).toMatchObject({ kind: 'running' });
    expect(row(answered(state, BUSY, BUSY))).toMatchObject({ kind: 'busy' });
  });

  it('may be the calls that have been cut off: one count with the others', () => {
    expect(kind(LOST, BUSY, LOST)).toBe('offline');
    expect(kind(BUSY, EMPTY_HANDED, LOST)).toBe('offline');
    expect(kind(LOST, LOST, BUSY)).toBe('silent');
    expect(kind(LOST, LOST, EMPTY_HANDED)).toBe('unreadable');
    expect(kind(LOST, LOST, WORKED, LOST)).toBe('lost');
  });

  it('are not blamed on the AI when there is no request to sort for', () => {
    const state = answered(start(), EMPTY_HANDED, EMPTY_HANDED, report({}, { ...SOME, activeRequests: 0 }));
    expect(state.next).toBeNull();
    expect(row(state)).toMatchObject({ kind: 'noRequests', count: 5, action: 'createRequest' });
  });

  it('are not blamed for a wait of another sort that comes after them', () => {
    const stoppedAtThree = play(start(), SENT, EMPTY_HANDED, SENT, EMPTY_HANDED, SENT, STOP, EMPTY_HANDED, RESUME);
    expect(answered(stoppedAtThree, report({}, HELD)).next).toEqual(IN_TEN_SECONDS);
    expect(answered(stoppedAtThree, report({ stopped: 'limit' }, HELD)).next).toEqual(IN_A_MINUTE);
  });
});

describe('a call that has been cut off', () => {
  const OFFLINE = [LOST, LOST, LOST];

  it('is repeated twice by itself, and then the motor stops until the person comes', () => {
    expect(answered(start(), LOST, LOST).next).toEqual(IN_A_MINUTE);
    const state = answered(start(), ...OFFLINE);
    expect(state.next).toBeNull();
    expect(row(state)).toMatchObject({ kind: 'offline', warning: true, count: null, action: 'tryAgain' });
    const again = play(state, TRY_AGAIN);
    expect(again.next).toEqual(AT_ONCE);
    expect(row(answered(again, LOST, LOST))).toMatchObject({ kind: 'lost' });
  });

  it.each([
    ['one', [LOST]],
    ['three', OFFLINE],
  ])('is repeated at once when something comes through after %s', (_many, lost) => {
    const state = answered(start(), ...lost);
    // The server has finished the portion all the same: there are fewer than were known, and that is no reason to stand.
    const read = play(state, server({ waitingItems: 1 }));
    expect(read.next).toEqual(AT_ONCE);
    expect(row(read)).toMatchObject({ kind: 'running', count: 1 });
    const nudged = play(state, NUDGE);
    expect(nudged.next).toEqual(AT_ONCE);
    expect(row(nudged)).toMatchObject({ kind: 'running' });
    expect(queueView(play(state, server({})))).toBeNull();
  });

  it('is not repeated for ever, however much comes through between the calls', () => {
    const state = answered(play(answered(start(), ...OFFLINE), server(SOME)), LOST);
    expect(state.next).toBeNull();
    expect(row(state)).toMatchObject({ kind: 'offline' });
  });

  it('is not repeated by itself after the person has said stop, but may be gone on with', () => {
    const state = play(start(), SENT, STOP, LOST);
    expect(state.next).toBeNull();
    expect(row(state)).toMatchObject({ kind: 'stopped', count: 5, hint: null, action: 'resume' });
    // The bar was open for a nudge, and what the call has done is not known.
    const unknown = play(start({}), NUDGE, SENT, SLOW, STOP, LOST);
    expect(unknown.next).toBeNull();
    expect(row(unknown)).toMatchObject({ kind: 'stopped', count: null, action: 'resume' });
    expect(row(play(unknown, RESUME))).toMatchObject({ kind: 'running' });
  });

  it('is not one that has been answered just before its time ran out', () => {
    const state = answered(start(), WORKED);
    expect(play(state, LOST)).toBe(state);
  });
});

describe('what has failed and is put back', () => {
  const back = (set: Left): QueueEvent => ({ type: 'retried', queue: queue(set) });

  it('starts the motor from an empty queue', () => {
    const state = play(start({ failed: 3 }), back({ waitingItems: 3 }));
    expect(state.next).toEqual(AT_ONCE);
    expect(queueView(state)).toMatchObject({ row: { kind: 'running', count: 3 }, failed: 0 });
  });

  it('starts it after a stop and after a reason too: the person has asked for it', () => {
    expect(play(start({ ...SOME, failed: 3 }), STOP, back({ waitingItems: 8 })).next).toEqual(AT_ONCE);
    const tired = answered(start(), BUSY, BUSY, BUSY);
    expect(row(answered(play(tired, back(SOME)), BUSY))).toMatchObject({ kind: 'busy' });
  });

  it('waits for the portion under way, and gets one of its own', () => {
    const state = play(start({ ...SOME, failed: 3 }), SENT, back({ waitingItems: 8 }));
    expect(state).toMatchObject({ calling: true, next: null });
    expect(play(state, report({ screened: 5 }, { failed: 3 })).next).toEqual(AT_ONCE);
  });
});

describe('readAnswer', () => {
  const data: PortionReport = { screened: 1, reviewed: 2, stopped: null, queue: queue(SOME) };

  it('takes a report', () => {
    expect(readAnswer({ ok: true, data })).toEqual({ type: 'report', report: data });
    expect(readAnswer({ ok: true, data: { ...data, stopped: 'busy' } })).toMatchObject({ report: { stopped: 'busy' } });
    // Not a connection that has been lost: that one is repeated by itself, and each try costs the adverts an attempt.
    const rejected = { ...data, stopped: 'refused' };
    expect(readAnswer({ ok: true, data: rejected })).toEqual({ type: 'report', report: rejected });
  });

  it('takes a denial with its key', () => {
    const error = 'common.errors.unauthorized';
    expect(readAnswer({ ok: false, error })).toEqual({ type: 'denied', error });
  });

  it.each([
    null,
    'An error occurred with your deployment',
    [],
    {},
    { error: { code: '504' } },
    { ok: false },
    { ok: true },
    { ok: true, data: null },
    { ok: true, data: { ...data, queue: undefined } },
    { ok: true, data: { ...data, queue: { ...data.queue, taken: null } } },
    { ok: true, data: { ...data, screened: '1' } },
    { ok: true, data: { ...data, stopped: 'tired' } },
    { ok: true, data: { ...data, stopped: 'toString' } },
  ])('takes %j for a call that has not got through', (body) => {
    expect(readAnswer(body)).toEqual({ type: 'lost' });
  });
});

describe('whatever comes in whatever order', () => {
  /*
   * Beside the bar goes the real queue, the way the server keeps it: a nudge adds to it, a portion
   * takes from it, and one that has been cut off may be finished there all the same.
   */
  type World = {
    motor: QueueMotor;
    real: QueueState;
    /** held by the portion under way */
    mine: number;
    /** added since it began: its answer may not know of them yet */
    added: number;
    path: string;
  };
  type Step = { event: QueueEvent } & Partial<Pick<World, 'real' | 'mine' | 'added'>>;

  const REASONS = [null, 'noRequests', 'noKey', 'limit', 'busy', 'failed', 'disabled'] as const;
  const left = ({ waitingItems, waitingMatches, taken }: QueueState) => waitingItems + waitingMatches + taken;
  const page = (real: QueueState) => ({ event: { type: 'server', queue: real } as const, real });

  /** How the portion under way may end, and what the server is left with. */
  function endings({ real, mine, added }: World): Step[] {
    const over = (event: QueueEvent, now: QueueState): Step => ({ event, real: now, mine: 0, added: 0 });
    const released = { ...real, waitingItems: real.waitingItems + mine, taken: real.taken - mine };
    const allFailed = { ...real, taken: real.taken - mine, failed: real.failed + mine };
    return [
      over({ type: 'denied', error: 'common.errors.unauthorized' }, released),
      over({ type: 'denied', error: 'common.errors.unknown' }, released),
      over(report({}, allFailed), allFailed),
      ...[...new Set([0, Math.max(mine - 1, 0), mine])].flatMap((sorted) => {
        const now = { ...released, waitingItems: released.waitingItems - sorted };
        const older = { ...now, waitingItems: now.waitingItems - added };
        const answers = (added > 0 ? [now, older] : [now]).flatMap((told) =>
          REASONS.map((stopped) => over(report({ reviewed: sorted, stopped }, told), now)),
        );
        return [over(LOST, now), ...answers];
      }),
    ];
  }

  /** What may come next: a button that is not there is not pressed. */
  function steps(world: World): Step[] {
    const { motor, real, mine, added } = world;
    // Three at a time are enough for every case, and the walk stays short.
    const put = left(real) < 3 ? 1 : 0;
    const grown = { ...real, waitingItems: real.waitingItems + put };
    const list: Step[] = [
      { event: NUDGE, real: grown, added: added + put },
      { ...page(grown), added: added + put },
      page(real),
      // Another tab has sorted the rest.
      { ...page({ ...real, waitingItems: 0, taken: mine }), added: 0 },
      page({ ...real, activeRequests: 1 - real.activeRequests }),
    ];
    if (motor.next) {
      const held = real.activeRequests > 0 ? Math.min(real.waitingItems, 2) : 0;
      const now = { ...real, waitingItems: real.waitingItems - held, taken: real.taken + held };
      list.push({ event: SENT, real: now, mine: held, added: 0 });
    }
    if (motor.calling) list.push({ event: SLOW }, ...endings(world));

    const view = queueView(motor);
    if (view?.failed) {
      const back = { ...real, waitingItems: real.waitingItems + real.failed, failed: 0 };
      list.push({ event: { type: 'retried', queue: back }, real: back });
    }
    if (view?.row?.show) list.push({ event: SHOWN });
    const action = view?.row?.action;
    if (action && action !== 'createRequest' && action !== 'reload') list.push({ event: { type: action } });
    return list;
  }

  const PLANNED = ['running', 'busy', 'lost', 'done', 'doneRest'];
  const PRESSED: Partial<Record<QueueEvent['type'], QueueRow['kind']>> = {
    stop: 'stopped',
    resume: 'running',
    tryNow: 'running',
    checkAgain: 'running',
    tryAgain: 'running',
  };

  /** Each call may have been paid for. */
  function givesUp(motor: QueueMotor, answer: QueueEvent): boolean {
    let state = motor;
    for (let call = 0; call < 3 && state.next; call += 1) state = answered(state, answer);
    return state.next === null;
  }

  const startsAtOnce = (state: QueueMotor) => state.next?.after === 0 || row(state)?.kind === 'noRequests';

  function rules(before: QueueMotor, event: QueueEvent, motor: QueueMotor, real: QueueState): Record<string, boolean> {
    const said = row(motor);
    const moves = motor.calling || motor.next !== null;
    const cutOff = event.type === 'lost' && !before.stopped;
    return {
      'what really waits is being sorted, or there is something to press':
        left(real) === 0 || moves || !!said?.action || said?.kind === 'disabled',
      'one portion at a time, and none after a stop': motor.next === null || !(motor.calling || motor.stopped),
      'what is known to wait is said': left(motor.queue) === 0 || said !== null,
      '«running» is never a lie': said?.kind !== 'running' || moves,
      'nothing is planned behind words that say otherwise': !motor.next || !said || PLANNED.includes(said.kind),
      'a button is answered at once': !PRESSED[event.type] || said?.kind === PRESSED[event.type],
      'the bar does not blink when a portion begins':
        event.type !== 'sent' || row(before)?.kind !== 'running' || said?.kind === 'running',
      'there is no bar once the page says that nothing waits':
        event.type !== 'server' || left(event.queue) > 0 || motor.calling || said === null,
      'a call that has been cut off is repeated by itself': !cutOff || motor.next !== null || said?.kind === 'offline',
      '… and at once when something comes through':
        !cutOff || (startsAtOnce(nextQueue(motor, NUDGE)) && (left(real) === 0 || startsAtOnce(nextQueue(motor, page(real).event)))),
      'three calls in a row without a result are the last': [LOST, BUSY, EMPTY_HANDED].every((answer) => givesUp(motor, answer)),
    };
  }

  it('what really waits is sorted or can be, one portion at a time, and the bar does not lie', () => {
    const met = new Set<string>();
    /** the shortest way to break a rule */
    const broken: Record<string, string> = {};
    const TWO: Left = { waitingItems: 2 };
    const lefts: Left[] = [{}, TWO, HELD, { ...TWO, taken: 1 }, { failed: 2 }, { ...TWO, activeRequests: 0 }];
    const tired = answered(start(TWO), report({ stopped: 'busy' }, TWO), report({ stopped: 'busy' }, TWO));
    let worlds = [...lefts.map(start), tired].map(
      (motor): World => ({ motor, real: motor.queue, mine: 0, added: 0, path: `${left(motor.queue)} left` }),
    );
    for (let depth = 0; depth < 8; depth += 1) {
      worlds = worlds.flatMap((world) =>
        steps(world).flatMap(({ event, ...now }) => {
          const next: World = { ...world, ...now, motor: nextQueue(world.motor, event), path: `${world.path} → ${event.type}` };
          for (const [rule, holds] of Object.entries(rules(world.motor, event, next.motor, next.real))) {
            if (!holds) broken[rule] ??= next.path;
          }
          const key = JSON.stringify([next.motor, next.real, next.mine, next.added]);
          if (met.has(key)) return [];
          met.add(key);
          return [next];
        }),
      );
    }
    expect(broken).toEqual({});
    expect(met.size).toBeGreaterThan(500);
  });
});
