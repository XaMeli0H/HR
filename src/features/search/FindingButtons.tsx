'use client';

import { Check } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { unstable_isUnrecognizedActionError, unstable_rethrow } from 'next/navigation';
import { useEffect, useEffectEvent, useOptimistic, useState, useTransition, type ReactNode } from 'react';
import { useRoomId } from '@/components/shell/RoomContext';
import { Button, FormError, Textarea } from '@/components/ui';
import type { ActionResult } from '@/lib/action';
import { cn } from '@/lib/cn';
import { ROOM_FIELD } from '@/lib/room-field';
import { RATING_REASON_MAX } from './const';
import { hideFindingAction, rateFindingAction } from './findingActions';
import { markStale } from './FreshList';
import { openReason, reasonAfterMark, reasonAnswered, reasonSent, reasonToSend, typeReason } from './reasonField';
import type { SearchRating } from './types';

type FindingButtonsProps = {
  id: number;
  /** the request it was found for: its conditions are what keeps such adverts out */
  requestId: number;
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
  // A mark counts from the press: what is typed before its answer is there is meant for it.
  const [mark, askFor] = useOptimistic(rating);
  const [field, setField] = useState(() => openReason(props.rating, props.reason));
  const [hidden, setHidden] = useState(props.hidden);
  const [removed, setRemoved] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [ratedHere, setRatedHere] = useState(false);
  const [note, setNote] = useState<'cleared' | 'reasonSaved' | 'reasonRemoved' | 'unhidden'>();
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  const collapsed = hidden && !props.inHidden;
  const byHand = props.byHand && !reviewed;

  /** What the server has answered; null when it refused or did not answer, and that is shown. */
  async function ask<T extends { at: number }>(call: () => Promise<ActionResult<T>>): Promise<T | null> {
    let at: number | undefined;
    try {
      const result = await call();
      if (result.ok) {
        at = result.data.at;
        return result.data;
      }
      setError(t(result.error));
    } catch (failure) {
      // Redirects are Next's own signals, not failures.
      unstable_rethrow(failure);
      // The request did not get through; what is typed stays.
      console.error(failure);
      setError(t(unstable_isUnrecognizedActionError(failure) ? 'common.errors.outdated' : 'common.errors.unknown'));
    } finally {
      // After a failure too: it may be only the answer that got lost.
      markStale(at);
    }
    return null;
  }

  function send<T extends { at: number }>(call: () => Promise<ActionResult<T>>, done: (data: T) => void) {
    setError(undefined);
    setNote(undefined);
    startTransition(async () => {
      const data = await ask(call);
      if (data) done(data);
    });
  }

  function rate(next: SearchRating) {
    // Pressed again: nothing to do.
    if (next === rating) return;
    send(
      () => {
        askFor(next);
        return rateFindingAction({ id: props.id, rating: next, [ROOM_FIELD]: roomId });
      },
      (answer) => {
        if (answer.removed) {
          setRemoved(true);
          return;
        }
        setRating(next);
        setRatedHere(true);
        setField((now) => reasonAfterMark(now, next));
        // Not only for «none»: a reason saved on the way to this button has just gone with its mark.
        setNote(next === 'none' ? 'cleared' : undefined);
        // Still there without its mark: the program has reviewed it by now.
        if (next === 'none') setReviewed(true);
      },
    );
  }

  /**
   * Not a transition on purpose: while one lasts, React holds back all the others, links included,
   * and the buttons are dead. What took the person off the field is to work at the first press.
   */
  async function saveReason(by: 'leaving' | 'button') {
    const said = removed ? null : reasonToSend(field, mark, by);
    if (said === null) return;
    setField((now) => reasonSent(now, said, mark));
    const answer = await ask(() =>
      rateFindingAction({ id: props.id, rating: mark, reason: said, [ROOM_FIELD]: roomId }),
    );
    setField((now) => reasonAnswered(now, said, answer !== null));
    if (!answer) return;
    if (answer.removed) {
      setRemoved(true);
      return;
    }
    setRating(mark);
    setRatedHere(true);
    setError(undefined);
    setNote(said ? 'reasonSaved' : 'reasonRemoved');
  }

  // «Back» on a phone takes the page away with the person still in the field: no blur comes then.
  const leaveForGood = useEffectEvent(() => void saveReason('leaving'));
  useEffect(() => () => leaveForGood(), []);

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
  const rated = shown && rating !== 'none';
  const unsaved = field.typed.trim() !== field.saved;
  // The words may have been typed on while the ones before them were being saved.
  const told = unsaved && (note === 'reasonSaved' || note === 'reasonRemoved') ? undefined : note;
  const status =
    pending || field.sent !== null ? 'saving' : removed ? 'removed' : collapsed ? 'hiddenLine' : told;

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

          {/* Out of date once rated here, but its place stays: a reason may be saved in the middle of a
              press, and what is below must not move from under the pointer. */}
          {props.ratedLine && rating !== 'none' && (
            <p className={cn('text-muted text-sm wrap-anywhere', ratedHere && 'invisible')}>{props.ratedLine}</p>
          )}

          {rating !== 'none' && (
            <div className="flex flex-col items-start gap-2">
              <label htmlFor={`finding-reason-${props.id}`} className="text-sm font-medium">
                {t('search.findings.reason')}
              </label>
              <Textarea
                id={`finding-reason-${props.id}`}
                aria-describedby={`finding-reason-hint-${props.id}`}
                rows={2}
                maxLength={RATING_REASON_MAX}
                value={field.typed}
                onChange={(e) => {
                  const typed = e.target.value;
                  setField((now) => typeReason(now, typed, mark));
                  setNote(undefined);
                }}
                onBlur={() => void saveReason('leaving')}
              />
              <p id={`finding-reason-hint-${props.id}`} className="text-muted text-xs">
                {t.rich(`search.findings.reasonHint.${rating}`, {
                  link: (chunks) => (
                    <Link href={`/search/requests/${props.requestId}`} className="text-accent hover:underline">
                      {chunks}
                    </Link>
                  ),
                })}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Always in the page, so that what appears in it is read out. Beside the save button it has a
          place of its own from the start: a row that opens on leaving the field would move what is
          below from under the pointer, and the press would be lost. */}
      <div
        className={cn(
          'flex items-center gap-3',
          rated ? 'min-h-10 sm:min-h-0' : 'flex-wrap',
          !status && !rated && 'sr-only',
        )}
      >
        {rated && (
          <Button
            variant="secondary"
            size="sm"
            // Not while the words are on their way: the press that sent them may be the one of this button.
            disabled={pending || (field.sent === null && !unsaved)}
            onClick={() => void saveReason('button')}
          >
            {t('search.findings.saveReason')}
          </Button>
        )}
        <p role="status" className="text-muted min-w-0 text-sm">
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
