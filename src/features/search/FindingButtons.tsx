'use client';

import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { unstable_isUnrecognizedActionError, unstable_rethrow, useRouter } from 'next/navigation';
import { useEffect, useState, useTransition, type ReactNode } from 'react';
import { useRoomId } from '@/components/shell/RoomContext';
import { Button, FormError, Textarea } from '@/components/ui';
import type { ActionResult } from '@/lib/action';
import { cn } from '@/lib/cn';
import { ROOM_FIELD } from '@/lib/room-field';
import { RATING_REASON_MAX } from './const';
import { hideFindingAction, rateFindingAction } from './findingActions';
import type { SearchRating } from './types';

/** Whether the lists kept for the «back» button are behind what was pressed on the findings since. */
let stale = false;

function markStale() {
  stale = true;
}

function takeStale(): boolean {
  const was = stale;
  stale = false;
  return was;
}

/**
 * The «back» button brings a list as it was read before the marks were made. This reads it again
 * once, when it appears; after that nothing moves under the hand.
 */
export function FreshFindings() {
  const router = useRouter();
  useEffect(() => {
    if (takeStale()) router.refresh();
  }, [router]);
  return null;
}

type FindingButtonsProps = {
  id: number;
  rating: SearchRating;
  reason: string | null;
  hidden: boolean;
  /** the list of hidden findings is shown: hiding does not fold the card there */
  inHidden: boolean;
  /** taken by hand and not reviewed: withdrawing the mark removes the finding */
  byHand: boolean;
  /** who rated it and when, already written; shown until the mark is set anew here */
  ratedLine: string | null;
  /** the card itself, drawn on the server; folded away with the buttons */
  children: ReactNode;
};

const PRESSED = 'border-accent ring-accent ring-1';

/**
 * A person's say on a finding. The card stays in its place after every press, so the state
 * it shows is kept here and the list is not read again.
 */
export function FindingButtons(props: FindingButtonsProps) {
  const t = useTranslations();
  const roomId = useRoomId();
  const [rating, setRating] = useState(props.rating);
  const [reason, setReason] = useState(props.reason ?? '');
  const [draft, setDraft] = useState(props.reason ?? '');
  const [hidden, setHidden] = useState(props.hidden);
  const [removed, setRemoved] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [ratedHere, setRatedHere] = useState(false);
  const [note, setNote] = useState<'cleared' | 'reasonSaved' | 'reasonRemoved' | 'unhidden'>();
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  const collapsed = hidden && !props.inHidden;
  const byHand = props.byHand && !reviewed;

  function send<T>(call: () => Promise<ActionResult<T>>, done: (data: T) => void) {
    setError(undefined);
    setNote(undefined);
    startTransition(async () => {
      try {
        const result = await call();
        if (result.ok) done(result.data);
        else setError(t(result.error));
      } catch (failure) {
        // Redirects are Next's own signals, not failures.
        unstable_rethrow(failure);
        // The request did not get through; what is typed stays.
        console.error(failure);
        setError(t(unstable_isUnrecognizedActionError(failure) ? 'common.errors.outdated' : 'common.errors.unknown'));
      } finally {
        // After a failure too: it may be only the answer that got lost.
        markStale();
      }
    });
  }

  /** `said`: undefined when no reason is given, empty to erase the one there is. */
  function mark(next: SearchRating, said: string | undefined, done: () => void) {
    send(
      () => rateFindingAction({ id: props.id, rating: next, reason: said, [ROOM_FIELD]: roomId }),
      (answer) => (answer.removed ? setRemoved(true) : done()),
    );
  }

  function rate(next: SearchRating) {
    // Pressed again: nothing to do.
    if (next === rating) return;
    mark(next, undefined, () => {
      setRating(next);
      setRatedHere(true);
      // The saved reason went with the mark it was given for; words not saved yet stay.
      setReason('');
      setDraft((typed) => (typed.trim() === reason ? '' : typed));
      if (next === 'none') {
        // Still there without its mark: the program has reviewed it by now.
        setReviewed(true);
        setNote('cleared');
      }
    });
  }

  function saveReason() {
    const said = draft.trim();
    mark(rating, said, () => {
      setReason(said);
      setRatedHere(true);
      setNote(said ? 'reasonSaved' : 'reasonRemoved');
    });
  }

  function hide(next: boolean) {
    send(
      () => hideFindingAction({ id: props.id, hidden: next, [ROOM_FIELD]: roomId }),
      () => {
        setHidden(next);
        if (!next && props.inHidden) setNote('unhidden');
      },
    );
  }

  const choice = (value: 'good' | 'bad') => (
    <Button
      variant="secondary"
      className={cn(rating === value && PRESSED)}
      aria-pressed={rating === value}
      disabled={pending}
      onClick={() => rate(value)}
    >
      {rating === value && <Check className="size-4" aria-hidden />}
      {t(`search.words.ratings.${value}`)}
    </Button>
  );

  const shown = !removed && !collapsed;
  const status = pending ? 'saving' : removed ? 'removed' : collapsed ? 'hiddenLine' : note;

  return (
    <div className="flex flex-col gap-3">
      {shown && props.children}

      {shown && (
        <div className="flex flex-col gap-3 border-t pt-3">
          <div className="flex flex-wrap items-center gap-2">
            {choice('good')}
            {byHand ? (
              <Button variant="secondary" disabled={pending} onClick={() => rate('none')}>
                {t('search.findings.remove')}
              </Button>
            ) : (
              <>
                {choice('bad')}
                {rating !== 'none' && (
                  <Button variant="ghost" disabled={pending} onClick={() => rate('none')}>
                    {t('search.findings.clear')}
                  </Button>
                )}
              </>
            )}
            <Button variant="ghost" className="ml-auto" disabled={pending} onClick={() => hide(!hidden)}>
              {t(hidden ? 'search.findings.unhide' : 'search.findings.hide')}
            </Button>
          </div>

          {props.ratedLine && !ratedHere && <p className="text-muted text-sm wrap-anywhere">{props.ratedLine}</p>}

          {rating !== 'none' && (
            <div className="flex flex-col items-start gap-2">
              <label htmlFor={`finding-reason-${props.id}`} className="text-sm font-medium">
                {t('search.findings.reason')}
              </label>
              <Textarea
                id={`finding-reason-${props.id}`}
                rows={2}
                maxLength={RATING_REASON_MAX}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setNote(undefined);
                }}
              />
              <Button variant="secondary" size="sm" disabled={pending || draft.trim() === reason} onClick={saveReason}>
                {t('search.findings.saveReason')}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Always in the page, so that what appears in it is read out. */}
      <div className={cn('flex flex-wrap items-center gap-3', !status && 'sr-only')}>
        <p role="status" className="text-muted text-sm">
          {status && t(`search.findings.${status}`)}
        </p>
        {collapsed && !removed && (
          <Button variant="secondary" size="sm" disabled={pending} onClick={() => hide(false)}>
            {t('search.findings.unhide')}
          </Button>
        )}
      </div>

      <FormError message={error} />
    </div>
  );
}
