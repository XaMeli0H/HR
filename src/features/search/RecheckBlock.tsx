'use client';

import Link from 'next/link';
import { unstable_isUnrecognizedActionError, unstable_rethrow } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, useTransition, type ReactNode } from 'react';
import { useRoomId } from '@/components/shell/RoomContext';
import { Button, buttonClass, FormError } from '@/components/ui';
import { ROOM_FIELD } from '@/lib/room-field';
import { ITEM_TTL_DAYS } from './const';
import { findingsHref } from './findingsView';
import type { RecheckEstimate } from './recheck';
import { startRecheckAction } from './requestActions';
import { priceRange } from './requestForm';

type RecheckBlockProps = {
  id: number;
  estimate: RecheckEstimate;
  /** the request has just been made: the next step is named even when there is nothing to check */
  created: boolean;
  /** adverts pasted before it wait for the review: it will see them, so the next step is not to paste */
  waiting: boolean;
};

/**
 * Where a request at work gets something to find: the adverts already collected, or new ones.
 * The page draws it even when there is nothing to offer: once the adverts are sent their count
 * is zero, and the word that they were sent must not go with it.
 */
export function RecheckBlock({ id, estimate, created, waiting }: RecheckBlockProps) {
  const t = useTranslations('search.requests.recheck');
  const tAll = useTranslations();
  const locale = useLocale();
  const roomId = useRoomId();
  /** Said until the person leaves the page, though the address forgets it at once. */
  const [justCreated] = useState(created);
  const [advertsWait] = useState(waiting);
  const [sent, setSent] = useState<number>();
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const { count } = estimate;

  useEffect(() => {
    if (!created) return;
    // The mark in the address is for this once: a reload or a bookmark must not say it again. Not at
    // once: on a page loaded anew the router begins to follow the address only after this effect.
    const timer = setTimeout(() => window.history.replaceState(null, '', window.location.pathname));
    return () => clearTimeout(timer);
  }, [created]);

  function start() {
    setError(undefined);
    startTransition(async () => {
      try {
        const result = await startRecheckAction({ id, [ROOM_FIELD]: roomId });
        if (result.ok) setSent(result.data.count);
        else setError(tAll(result.error));
      } catch (failure) {
        unstable_rethrow(failure);
        console.error(failure);
        setError(tAll(unstable_isUnrecognizedActionError(failure) ? 'common.errors.outdated' : 'common.errors.unknown'));
      }
    });
  }

  const toFindings = (
    <Link href={findingsHref({ show: 'new', requestId: id, page: 1 })} className={buttonClass('secondary')}>
      {t('toFindings')}
    </Link>
  );
  let said: ReactNode;
  let step: ReactNode;
  if (sent !== undefined) {
    said = <p>{t('sent', { count: sent })}</p>;
    step = sent > 0 && toFindings;
  } else if (count > 0) {
    const { from, to } = priceRange(estimate, locale);
    said = (
      <>
        <p>{t('offer', { days: ITEM_TTL_DAYS, count })}</p>
        <p>
          {from === null ? t('priceUpTo', { to }) : t('price', { from, to })} {t('others', { count })}
        </p>
      </>
    );
    step = (
      <Button variant="secondary" disabled={pending} onClick={start}>
        {t(pending ? 'starting' : 'start')}
      </Button>
    );
  } else if (justCreated && advertsWait) {
    said = <p>{t('createdWaiting')}</p>;
    step = toFindings;
  } else if (justCreated) {
    said = <p>{t('created')}</p>;
    step = (
      <Link href="/search/sources" className={buttonClass('secondary')}>
        {t('paste')}
      </Link>
    );
  } else {
    return null;
  }

  return (
    <div className="bg-accent-soft flex flex-col items-start gap-3 rounded-lg p-4 text-sm">
      {/* In the page before the press, so that what it changes to is read out. */}
      <div role="status" className="flex max-w-prose flex-col gap-1">
        {said}
      </div>
      <FormError message={error} />
      {step}
    </div>
  );
}
