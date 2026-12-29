'use client';

import { Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useRoomId } from '@/components/shell/RoomContext';
import { ConfirmButton, FormError } from '@/components/ui';
import { ROOM_FIELD } from '@/lib/room-field';
import { removeItemAction } from './itemActions';

/** Deletes an advert after confirmation; the page decides who sees the button. */
export function DeleteItemButton({ id }: { id: number }) {
  const t = useTranslations();
  const roomId = useRoomId();
  const [error, setError] = useState<string>();

  async function remove() {
    setError(undefined);
    const result = await removeItemAction({ id, [ROOM_FIELD]: roomId });
    if (!result.ok) setError(t(result.error));
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <ConfirmButton size="sm" variant="ghost" message={t('search.item.deleteConfirm')} onConfirm={remove}>
        <Trash2 className="size-4" aria-hidden />
        {t('search.item.delete')}
      </ConfirmButton>
      <FormError message={error} />
    </div>
  );
}
