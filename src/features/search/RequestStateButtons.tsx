'use client';

import { Trash2 } from 'lucide-react';
import { unstable_isUnrecognizedActionError, unstable_rethrow, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { useRoomId } from '@/components/shell/RoomContext';
import { Button, ConfirmButton, FormError } from '@/components/ui';
import type { ActionResult } from '@/lib/action';
import { cn } from '@/lib/cn';
import { ROOM_FIELD } from '@/lib/room-field';
import { removeRequestAction, setRequestStateAction } from './requestActions';
import type { SearchRequestState } from './types';

/** What the first button does: a request at work can be stopped, any other set to work. */
const TURN = {
  active: { to: 'paused', label: 'pause' },
  paused: { to: 'active', label: 'resume' },
  archived: { to: 'active', label: 'restore' },
} as const satisfies Record<SearchRequestState, { to: SearchRequestState; label: string }>;

type RequestStateButtonsProps = {
  id: number;
  title: string;
  state: SearchRequestState;
  canDelete: boolean;
  /** at the end of a table row, in two lines until the screen is wide; otherwise under a heading */
  inTable?: boolean;
};

/** Pause, archive and removal of a request: in the list and on its own page. */
export function RequestStateButtons({ id, title, state, canDelete, inTable = false }: RequestStateButtonsProps) {
  const t = useTranslations('search.requests');
  const tAll = useTranslations();
  const roomId = useRoomId();
  const router = useRouter();
  const [target, setTarget] = useState<SearchRequestState>();
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  async function send(call: () => Promise<ActionResult<unknown>>, done?: () => void) {
    setError(undefined);
    try {
      const result = await call();
      if (result.ok) done?.();
      else setError(tAll(result.error));
    } catch (failure) {
      // After a removal the server leads to the list: a redirect is Next's own signal, not a failure.
      unstable_rethrow(failure);
      console.error(failure);
      setError(tAll(unstable_isUnrecognizedActionError(failure) ? 'common.errors.outdated' : 'common.errors.unknown'));
    }
  }

  function turn(to: SearchRequestState) {
    setTarget(to);
    // A request set to work again has not seen the adverts that came without it. Its own page offers
    // to check them and the table does not, so the table leads there; the buttons wait for that page.
    const open = inTable && to === 'active' ? () => router.push(`/search/requests/${id}`) : undefined;
    startTransition(() => send(() => setRequestStateAction({ id, state: to, [ROOM_FIELD]: roomId }), open));
  }

  const step = (to: SearchRequestState, label: string, variant: 'secondary' | 'ghost') => (
    <Button size="sm" variant={variant} disabled={pending} onClick={() => turn(to)}>
      {pending && target === to ? t('saving') : t(`states.${label}`)}
    </Button>
  );

  return (
    <div className={cn('flex flex-col gap-2', inTable ? 'items-end' : 'items-start')}>
      {/*
        The cell of a table shrinks to its narrowest content, which for a wrapping row is one button under
        another: the least width holds the longest pair of buttons of all languages.
      */}
      <div className={cn('flex flex-wrap gap-1', inTable && 'justify-end sm:min-w-68 2xl:min-w-0 2xl:flex-nowrap')}>
        {step(TURN[state].to, TURN[state].label, 'secondary')}
        {state !== 'archived' && step('archived', 'archive', 'ghost')}
        {canDelete && (
          <ConfirmButton
            size="sm"
            variant="ghost"
            disabled={pending}
            message={<span className="wrap-anywhere">{t('removeConfirm', { title, state })}</span>}
            onConfirm={() => send(() => removeRequestAction({ id, [ROOM_FIELD]: roomId }))}
          >
            <Trash2 className="size-4" aria-hidden />
            {t('remove')}
          </ConfirmButton>
        )}
      </div>
      {/* In a table the cell is as narrow as its buttons and its text does not wrap: the message needs room of its own. */}
      {error && (
        <div className="max-w-xs text-left whitespace-normal">
          <FormError message={error} />
        </div>
      )}
    </div>
  );
}
