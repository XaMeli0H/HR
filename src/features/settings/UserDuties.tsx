'use client';

import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { useRoomId } from '@/components/shell/RoomContext';
import { ROOM_FIELD } from '@/lib/room-field';
import { setDutiesAction } from './actions';
import { DUTIES, type Duty } from './people';

type Props = { id: number; name: string; duties: Record<Duty, boolean>; readOnly: boolean };

/** «Sales» and «Recruiter» ticks of one employee; every click is saved at once. */
export function UserDuties({ id, name, duties, readOnly }: Props) {
  const t = useTranslations();
  const roomId = useRoomId();
  const [value, setValue] = useState(duties);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  function change(duty: Duty, checked: boolean) {
    const before = value;
    const next = { isSales: value.isSales, isRecruiter: value.isRecruiter, [duty]: checked };
    setValue(next);
    startTransition(async () => {
      const result = await setDutiesAction({ id, ...next, [ROOM_FIELD]: roomId });
      setError(result.ok ? undefined : t(result.error));
      if (!result.ok) setValue(before);
    });
  }

  return (
    <div role="group" aria-label={`${t('settings.users.duties')}: ${name}`} className="flex flex-col gap-1">
      {DUTIES.map((duty) => (
        <label key={duty} className="flex items-center gap-2 text-sm whitespace-nowrap">
          <input
            type="checkbox"
            checked={value[duty]}
            disabled={pending || readOnly}
            onChange={(e) => change(duty, e.target.checked)}
            className="accent-accent size-4"
          />
          {t(`settings.users.${duty}`)}
        </label>
      ))}
      {error && <p className="text-danger text-xs">{error}</p>}
    </div>
  );
}
