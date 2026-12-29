'use client';

import Link from 'next/link';
import { unstable_isUnrecognizedActionError, unstable_rethrow } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState, useTransition, type ReactNode } from 'react';
import { useRoomId } from '@/components/shell/RoomContext';
import { Button, buttonClass, FormError, Select } from '@/components/ui';
import { cn } from '@/lib/cn';
import { ROOM_FIELD } from '@/lib/room-field';
import { findingsHref } from './findingsView';
import { markStale } from './FreshList';
import { nudgeQueue } from './queueSignal';
import { promoteItemAction } from './rejectedActions';
import type { PromoteChoice } from './rejectedView';

type PromoteFormProps = {
  itemId: number;
  /** requests the advert can be taken for */
  options: PromoteChoice[];
  /** the request of the filter, chosen beforehand */
  initial: number | undefined;
  /** the button that deletes the advert, for those who may; it goes once the advert is taken */
  remove: ReactNode;
};

/** «Suits after all»: one press takes a rejected advert into the findings of a request. */
export function PromoteForm({ itemId, options, initial, remove }: PromoteFormProps) {
  const t = useTranslations();
  const roomId = useRoomId();
  const [chosen, setChosen] = useState(initial);
  const [added, setAdded] = useState<PromoteChoice>();
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const only = options.length === 1 ? options[0] : undefined;
  const nameOf = ({ title, paused }: PromoteChoice) => (paused ? t('search.item.pausedOption', { title }) : title);

  function take() {
    const request = only ?? options.find((option) => option.id === chosen);
    if (!request) {
      setError(t('search.errors.requestRequired'));
      return;
    }
    setError(undefined);
    startTransition(async () => {
      let at: number | undefined;
      try {
        const result = await promoteItemAction({ itemId, requestId: request.id, [ROOM_FIELD]: roomId });
        if (result.ok) {
          at = result.data.at;
          setAdded(request);
          // The queue may have grown, and the page is not read anew.
          nudgeQueue();
        } else {
          setError(t(result.error));
        }
      } catch (failure) {
        // Redirects are Next's own signals, not failures.
        unstable_rethrow(failure);
        // The request did not get through; the choice stays.
        console.error(failure);
        setError(t(unstable_isUnrecognizedActionError(failure) ? 'common.errors.outdated' : 'common.errors.unknown'));
      } finally {
        // After a failure too: it may be only the answer that got lost.
        markStale(at);
      }
    });
  }

  return (
    <div className="flex flex-col gap-2">
      {!added && (
        <div className="flex flex-wrap items-center gap-2">
          {options.length === 0 ? (
            <Link href="/search/requests/new" className={buttonClass('secondary')}>
              {t('search.rejected.createRequest')}
            </Link>
          ) : (
            <>
              {!only && (
                <Select
                  aria-label={t('search.rejected.choose')}
                  className="min-w-0 sm:w-64"
                  value={chosen ?? ''}
                  disabled={pending}
                  onChange={(e) => {
                    setChosen(e.target.value ? Number(e.target.value) : undefined);
                    setError(undefined);
                  }}
                >
                  <option value="">{t('search.rejected.choose')}</option>
                  {options.map((option) => (
                    <option key={option.id} value={option.id}>
                      {nameOf(option)}
                    </option>
                  ))}
                </Select>
              )}
              {/* A title is as long as its author made it: the button wraps instead of sticking out. */}
              <Button
                className={cn(only && 'h-auto! min-h-10 max-w-full py-1.5 wrap-anywhere whitespace-normal! sm:min-h-9')}
                disabled={pending}
                onClick={take}
              >
                {pending
                  ? t('search.rejected.taking')
                  : only
                    ? t('search.rejected.takeFor', { title: nameOf(only) })
                    : t('search.rejected.take')}
              </Button>
            </>
          )}
          {remove && <div className="ml-auto">{remove}</div>}
        </div>
      )}

      {/* Always in the page, so that what appears in it is read out. */}
      <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-sm', !added && 'sr-only')}>
        <p role="status" className="wrap-anywhere">
          {added ? t('search.rejected.added', { title: added.title }) : ''}
        </p>
        {added && (
          <Link href={findingsHref({ show: 'good', requestId: added.id, page: 1 })} className="text-accent py-1 hover:underline">
            {t('search.rejected.openFindings')}
          </Link>
        )}
      </div>

      <FormError message={error} />
    </div>
  );
}
