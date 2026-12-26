'use client';

import { useTranslations } from 'next-intl';
import { unstable_isUnrecognizedActionError, unstable_rethrow } from 'next/navigation';
import { useRef, useState, useTransition, type FormEvent } from 'react';
import { useRoomId } from '@/components/shell/RoomContext';
import type { ActionResult } from '@/lib/action';
import { ROOM_FIELD } from '@/lib/room-field';

/**
 * Submits a form to a server action without React's automatic form reset, so
 * the typed values stay when the action returns an error or the request fails. Errors come back
 * translated: `formError` and `fieldError(name)`.
 */
export function useActionForm<T>(
  action: (form: FormData) => Promise<ActionResult<T>>,
  onSuccess?: (data: T) => void,
) {
  const t = useTranslations();
  const [result, setResult] = useState<ActionResult<T> | null>(null);
  const [pending, startTransition] = useTransition();
  const roomId = useRoomId();
  // A second Enter or tap while the first request is still on its way must not send the form twice.
  const sending = useRef(false);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    // Inside a room: the action checks that the session is still in this room.
    if (roomId !== undefined) form.set(ROOM_FIELD, String(roomId));
    if (sending.current) return;
    sending.current = true;
    startTransition(async () => {
      let next: ActionResult<T> | undefined;
      try {
        next = await action(form);
      } catch (error) {
        // Redirects and "not found" are Next's own signals, not failures.
        unstable_rethrow(error);
        // The request itself failed (no connection, the server restarted): say so in the
        // form and keep what was typed, instead of replacing the page with the error screen.
        console.error(error);
        // A new version was released while this page stayed open: its forms are gone on the server.
        next = { ok: false, error: unstable_isUnrecognizedActionError(error) ? 'common.errors.outdated' : 'common.errors.unknown' };
      } finally {
        sending.current = false;
      }
      if (!next) return;
      setResult(next);
      if (next.ok) onSuccess?.(next.data);
    });
  }

  const failed = result && !result.ok ? result : null;
  return {
    onSubmit,
    pending,
    result,
    formError: failed ? t(failed.error) : undefined,
    fieldError: (field: string) => {
      const key = failed?.fieldErrors?.[field];
      return key ? t(key) : undefined;
    },
  };
}
