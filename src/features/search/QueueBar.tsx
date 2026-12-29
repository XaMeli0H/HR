'use client';

import { LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { unstable_isUnrecognizedActionError, unstable_rethrow, usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useReducer, useRef, useState, useTransition, type Dispatch, type MouseEvent } from 'react';
import { useRoomId } from '@/components/shell/RoomContext';
import { Button, buttonClass, FormError } from '@/components/ui';
import { cn } from '@/lib/cn';
import { ROOM_FIELD } from '@/lib/room-field';
import type { QueueState } from './queue';
import { retryFailedAction } from './queueActions';
import { onQueueNudge } from './queueSignal';
import {
  nextQueue,
  queueView,
  queueWords,
  readAnswer,
  startQueue,
  type QueueAction,
  type QueueEvent,
  type QueueMotor,
} from './queueView';

/** A call that is over sooner is not worth showing when nothing was known to wait. */
const SLOW_MS = 1_000;

/** The server works for five minutes at most: an answer that has not come by now is not coming. */
const CALL_MAX_MS = 6 * 60_000;

const FINDINGS = '/search';

const ROW = 'flex flex-col gap-2 rounded-md border px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-4';
const CALM = 'bg-surface';
const WARNING = 'bg-warning-soft border-transparent';

/** Names the room of the page: the server refuses to work in another one. */
function roomForm(roomId: number | undefined): FormData {
  const form = new FormData();
  if (roomId !== undefined) form.set(ROOM_FIELD, String(roomId));
  return form;
}

/** Asks for one portion; null when the answer is not wanted any more. */
async function askPortion(roomId: number | undefined, signal: AbortSignal): Promise<QueueEvent | null> {
  try {
    const response = await fetch('/api/search/portion', { method: 'POST', body: roomForm(roomId), signal });
    const body: unknown = await response.json();
    return signal.aborted ? null : readAnswer(body);
  } catch (error) {
    if (signal.aborted) return null;
    // No connection, or the hosting has answered with a page of its own instead of our JSON.
    console.error(error);
    return { type: 'lost' };
  }
}

/** The timers and the calls; what comes next and when is decided by `nextQueue`. */
function useQueueMotor(queue: QueueState, roomId: number | undefined): [QueueMotor, Dispatch<QueueEvent>] {
  const [state, dispatch] = useReducer(nextQueue, queue, startQueue);
  // The page has been read anew and has brought new numbers.
  const [seen, setSeen] = useState(queue);
  if (queue !== seen) {
    setSeen(queue);
    dispatch({ type: 'server', queue });
  }

  const { next, calling } = state;
  useEffect(() => {
    if (!next) return;
    // A timer even without a pause: StrictMode runs the first effects twice, and two calls would be paid for.
    const timer = setTimeout(() => dispatch({ type: 'sent' }), next.after);
    return () => clearTimeout(timer);
  }, [next]);

  useEffect(() => {
    if (!calling) return;
    const controller = new AbortController();
    const slow = setTimeout(() => dispatch({ type: 'slow' }), SLOW_MS);
    const late = setTimeout(() => {
      controller.abort();
      dispatch({ type: 'lost' });
    }, CALL_MAX_MS);
    askPortion(roomId, controller.signal).then((event) => {
      if (event) dispatch(event);
    });
    return () => {
      clearTimeout(slow);
      clearTimeout(late);
      controller.abort();
    };
  }, [calling, roomId]);

  useEffect(() => onQueueNudge(() => dispatch({ type: 'nudge' })), []);

  return [state, dispatch];
}

/**
 * The bar under the tabs of the search: it has the adverts sorted, portion after portion, and says
 * how it goes. The layout it stands in stays between the tabs, so the work goes on wherever the
 * person is in the section. The lists are never read anew without a press: a card may be being read.
 */
export function QueueBar({ queue, isHost }: { queue: QueueState; isHost: boolean }) {
  const t = useTranslations();
  const router = useRouter();
  const pathname = usePathname();
  const [state, dispatch] = useQueueMotor(queue, useRoomId());
  const [opening, startOpening] = useTransition();

  const view = queueView(state);
  const row = view?.row ?? null;
  const failed = view?.failed ?? 0;
  const action = row?.action ?? null;
  const words = row && queueWords(row, isHost);
  // «Create a request» explains the number, so there the number comes first.
  const countFirst = row?.kind === 'noRequests';

  /** The pressed button still has the focus; when the link comes in its place, the focus goes there. */
  const focused = useRef(false);
  const createLink = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (action && action !== 'createRequest') return;
    if (focused.current && document.activeElement === document.body) createLink.current?.focus({ preventScroll: true });
    focused.current = false;
  }, [action]);

  function press(event: MouseEvent, pressed: Exclude<QueueAction, 'createRequest'>) {
    // The second half of a double click: by now another button stands in this place.
    if (event.detail > 1) return;
    focused.current = event.currentTarget === document.activeElement;
    if (pressed === 'reload') window.location.reload();
    else dispatch({ type: pressed });
  }

  function showFindings() {
    startOpening(() => {
      // Within the transition: the bar goes when the list comes, not before it.
      dispatch({ type: 'shown' });
      // Always without filters: they might hide the very findings that are new.
      if (pathname === FINDINGS && !window.location.search) router.refresh();
      else router.push(FINDINGS);
    });
  }

  return (
    <div className={cn(view && 'mb-4 flex flex-col gap-2')}>
      {/* Both lines are always in the page, so that what appears in them is read out. */}
      <div className={row ? cn(ROW, row.warning ? WARNING : CALM) : 'sr-only'}>
        <div className="flex min-w-0 gap-2">
          {/* An answer may take minutes: the sign tells that the page has not frozen. */}
          {row?.kind === 'running' && <LoaderCircle className="text-accent mt-0.5 size-4 shrink-0 animate-spin" aria-hidden />}
          <div className="min-w-0 wrap-anywhere">
            <p>
              {row?.count && countFirst ? `${t('search.queue.waitingFirst', { count: row.count })} ` : null}
              {/* Without the number, which changes with every portion. */}
              <span role="status" aria-live="polite">
                {words && t(words.key)}
              </span>
              {row?.count && !countFirst ? ` ${t('search.queue.waiting', { count: row.count })}` : null}
            </p>
            {row?.hint && <p className="text-muted text-xs">{t(`search.queue.hint.${row.hint}`)}</p>}
          </div>
        </div>
        {(action || row?.show || words?.raiseLimit) && (
          // The action button comes last and still keeps its place when the other one appears: at the right
          // edge from `sm` up; on a phone at the left one, or in the line above if both do not fit in one.
          <div className="flex flex-row-reverse flex-wrap-reverse justify-end gap-2 sm:shrink-0 sm:flex-row">
            {row?.show && (
              <Button variant="secondary" size="sm" disabled={opening} onClick={showFindings}>
                {t('search.queue.showFindings')}
              </Button>
            )}
            {words?.raiseLimit && (
              <Link href="/rooms" className={buttonClass('secondary', 'sm')}>
                {t('search.queue.action.raiseLimit')}
              </Link>
            )}
            {action === 'createRequest' ? (
              <Link ref={createLink} href="/search/requests/new" className={buttonClass('secondary', 'sm')}>
                {t('search.queue.action.createRequest')}
              </Link>
            ) : (
              action && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={(event) => press(event, action)}
                  onBlur={() => (focused.current = false)}
                >
                  {t(`search.queue.action.${action}`)}
                </Button>
              )
            )}
          </div>
        )}
      </div>

      <div className={failed > 0 ? cn(ROW, WARNING) : 'sr-only'}>
        {/* This number changes rarely, and each time it is news. */}
        <p role="status" className="min-w-0 wrap-anywhere">
          {failed > 0 && t('search.queue.failed', { count: failed })}
        </p>
        {failed > 0 && <RetryFailed onRetried={(retried) => dispatch({ type: 'retried', queue: retried })} />}
      </div>
    </div>
  );
}

/** On its own, so that an error goes away together with what it was about. */
function RetryFailed({ onRetried }: { onRetried: (queue: QueueState) => void }) {
  const t = useTranslations();
  const roomId = useRoomId();
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  function retry() {
    setError(undefined);
    startTransition(async () => {
      try {
        const result = await retryFailedAction(roomForm(roomId));
        if (result.ok) onRetried(result.data);
        else setError(t(result.error));
      } catch (failure) {
        // Redirects are Next's own signals, not failures.
        unstable_rethrow(failure);
        console.error(failure);
        setError(t(unstable_isUnrecognizedActionError(failure) ? 'common.errors.outdated' : 'common.errors.unknown'));
      }
    });
  }

  return (
    <div className="flex flex-col items-start gap-2 sm:items-end">
      <Button variant="secondary" size="sm" disabled={pending} onClick={retry}>
        {t('search.queue.retryFailed')}
      </Button>
      <FormError message={error} />
    </div>
  );
}
