'use client';

import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { useRoomId } from '@/components/shell/RoomContext';
import { ROOM_FIELD } from '@/lib/room-field';
import { setOwnerAction } from './actions';

/** The host's «Owner» tick of one employee; saved at once. */
export function OwnerToggle({ id, name, isOwner }: { id: number; name: string; isOwner: boolean }) {
  const t = useTranslations();
  const roomId = useRoomId();
  const [value, setValue] = useState(isOwner);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  function change(next: boolean) {
    setValue(next);
    startTransition(async () => {
      const result = await setOwnerAction({ id, isOwner: next, [ROOM_FIELD]: roomId });
      setError(result.ok ? undefined : t(result.error));
      if (!result.ok) setValue(!next);
    });
  }

  return (
    <div className="mt-1">
      <label className="flex items-center gap-2 text-sm whitespace-nowrap">
        <input
          type="checkbox"
          aria-label={`${t('settings.users.isOwner')}: ${name}`}
          checked={value}
          disabled={pending}
          onChange={(e) => change(e.target.checked)}
          className="accent-accent size-4"
        />
        {t('settings.users.isOwner')}
      </label>
      {error && <p className="text-danger text-xs">{error}</p>}
    </div>
  );
}
