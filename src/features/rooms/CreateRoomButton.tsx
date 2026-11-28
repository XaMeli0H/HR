'use client';

import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Dialog, Field, FormError, Input, useActionForm } from '@/components/ui';
import { createRoomAction } from './actions';
import { ROOM_NAME_MAX_LENGTH } from './limits';

function CreateRoomForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations();
  const { onSubmit, pending, formError, fieldError } = useActionForm(createRoomAction, onDone);

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <FormError message={formError} />
      <Field label={t('rooms.name')} htmlFor="room-name" error={fieldError('name')}>
        <Input id="room-name" name="name" maxLength={ROOM_NAME_MAX_LENGTH} required autoFocus />
      </Field>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="demo" className="mt-0.5" />
        <span>
          {t('rooms.withDemo')}
          <span className="text-muted block text-xs">{t('rooms.withDemoHint')}</span>
        </span>
      </label>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone} disabled={pending}>
          {t('common.actions.cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? t('rooms.creating') : t('rooms.create')}
        </Button>
      </div>
    </form>
  );
}

export function CreateRoomButton() {
  const t = useTranslations('rooms');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden />
        {t('add')}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('add')}>
        <CreateRoomForm onDone={() => setOpen(false)} />
      </Dialog>
    </>
  );
}
