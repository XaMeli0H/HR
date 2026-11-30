'use client';

import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button, ConfirmButton, Dialog, Field, FormError, Input, useActionForm } from '@/components/ui';
import { deleteRoomAction, enterRoomAction, loadDemoAction, loadDemoHousingAction, renameRoomAction } from './actions';
import { ROOM_NAME_MAX_LENGTH } from './limits';

function RenameForm({ id, name, onDone }: { id: number; name: string; onDone: () => void }) {
  const t = useTranslations();
  const { onSubmit, pending, formError, fieldError } = useActionForm(renameRoomAction, onDone);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <input type="hidden" name="id" value={id} />
      <FormError message={formError} />
      <Field label={t('rooms.name')} htmlFor={`room-name-${id}`} error={fieldError('name')}>
        <Input id={`room-name-${id}`} name="name" defaultValue={name} maxLength={ROOM_NAME_MAX_LENGTH} required autoFocus />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t('common.actions.cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {t('common.actions.save')}
        </Button>
      </div>
    </form>
  );
}

/** Enter, rename, load demo data and delete for one row of the rooms page. */
export function RoomRowActions({
  id,
  name,
  canLoadDemo,
  canLoadHousing,
}: {
  id: number;
  name: string;
  canLoadDemo: boolean;
  canLoadHousing: boolean;
}) {
  const t = useTranslations();
  const [renaming, setRenaming] = useState(false);
  const [error, setError] = useState<string>();
  const [entering, startEntering] = useTransition();

  async function run(action: (input: { id: number }) => Promise<{ ok: true } | { ok: false; error: string }>) {
    const result = await action({ id });
    setError(result.ok ? undefined : t(result.error));
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex justify-end gap-2">
        <Button size="sm" disabled={entering} onClick={() => startEntering(() => run(enterRoomAction))}>
          {t('rooms.enter')}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setRenaming(true)}>
          {t('rooms.rename')}
        </Button>
        {canLoadDemo && (
          <ConfirmButton
            size="sm"
            confirmVariant="primary"
            message={t('rooms.loadDemoConfirm', { name })}
            onConfirm={() => run(loadDemoAction)}
          >
            {t('rooms.loadDemo')}
          </ConfirmButton>
        )}
        {canLoadHousing && (
          <ConfirmButton
            size="sm"
            confirmVariant="primary"
            message={t('rooms.loadHousingConfirm', { name })}
            onConfirm={() => run(loadDemoHousingAction)}
          >
            {t('rooms.loadHousing')}
          </ConfirmButton>
        )}
        <ConfirmButton size="sm" message={t('rooms.deleteConfirm', { name })} onConfirm={() => run(deleteRoomAction)}>
          {t('rooms.delete')}
        </ConfirmButton>
      </div>
      {error && <p className="text-danger w-max max-w-56 text-right text-xs whitespace-normal">{error}</p>}
      <Dialog open={renaming} onClose={() => setRenaming(false)} title={t('rooms.renameTitle', { name })}>
        <RenameForm id={id} name={name} onDone={() => setRenaming(false)} />
      </Dialog>
    </div>
  );
}
