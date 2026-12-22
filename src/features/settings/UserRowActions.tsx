'use client';

import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button, ConfirmButton, Dialog, Field, FormError, Input, useActionForm } from '@/components/ui';
import { useRoomId } from '@/components/shell/RoomContext';
import { ROOM_FIELD } from '@/lib/room-field';
import { deactivateUserAction, inviteAgainAction, reactivateUserAction, setPasswordAction } from './actions';
import type { InviteResult } from './inviteMail';
import { InviteNotice } from './InviteNotice';

function SetPasswordForm({ id, onDone }: { id: number; onDone: () => void }) {
  const t = useTranslations();
  const { onSubmit, pending, formError, fieldError } = useActionForm(setPasswordAction, onDone);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <input type="hidden" name="id" value={id} />
      <p className="text-muted text-sm">{t('settings.users.setPasswordHint')}</p>
      <FormError message={formError} />
      <Field label={t('settings.users.newPassword')} htmlFor={`password-${id}`} error={fieldError('password')}>
        <Input
          id={`password-${id}`}
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
          autoFocus
        />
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

/** Set password and deactivate / reactivate for one employee row of the settings page. */
export function UserRowActions({
  id,
  name,
  disabled,
  isSelf,
  invited,
  canManage,
}: {
  id: number;
  name: string;
  disabled: boolean;
  isSelf: boolean;
  /** invited by e-mail, no password yet */
  invited: boolean;
  /** the room's owner or a host; others only change their own password */
  canManage: boolean;
}) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [invite, setInvite] = useState<InviteResult | null>(null);
  const [sending, startSending] = useTransition();
  const roomId = useRoomId();

  function inviteAgain() {
    startSending(async () => {
      const result = await inviteAgainAction({ id, [ROOM_FIELD]: roomId });
      setError(result.ok ? undefined : t(result.error));
      if (result.ok) setInvite(result.data);
    });
  }

  async function toggle() {
    const result = await (disabled ? reactivateUserAction : deactivateUserAction)({ id });
    setError(result.ok ? undefined : t(result.error));
  }

  if (!canManage && !isSelf) return null;

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex justify-end gap-2">
        {invited && !disabled && (
          <Button size="sm" variant="secondary" onClick={inviteAgain} disabled={sending}>
            {t('settings.users.inviteAgain')}
          </Button>
        )}
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
          {t('settings.users.setPassword')}
        </Button>
        {disabled ? (
          <ConfirmButton
            size="sm"
            confirmVariant="primary"
            message={t('settings.users.reactivateConfirm', { name })}
            onConfirm={toggle}
          >
            {t('settings.users.reactivate')}
          </ConfirmButton>
        ) : (
          !isSelf && (
            <ConfirmButton size="sm" message={t('settings.users.deactivateConfirm', { name })} onConfirm={toggle}>
              {t('settings.users.deactivate')}
            </ConfirmButton>
          )
        )}
      </div>
      {error && <p className="text-danger w-max max-w-56 text-right text-xs whitespace-normal">{error}</p>}
      <Dialog open={invite !== null} onClose={() => setInvite(null)} title={t('settings.users.inviteTitle', { name })}>
        {invite && <InviteNotice invite={invite} onDone={() => setInvite(null)} />}
      </Dialog>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('settings.users.setPasswordTitle', { name })}>
        <SetPasswordForm id={id} onDone={() => setOpen(false)} />
      </Dialog>
    </div>
  );
}
