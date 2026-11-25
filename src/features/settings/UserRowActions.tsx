'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, ConfirmButton, Dialog, Field, FormError, Input, useActionForm } from '@/components/ui';
import { deactivateUserAction, reactivateUserAction, setPasswordAction } from './actions';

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
}: {
  id: number;
  name: string;
  disabled: boolean;
  isSelf: boolean;
}) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();

  async function toggle() {
    const result = await (disabled ? reactivateUserAction : deactivateUserAction)({ id });
    setError(result.ok ? undefined : t(result.error));
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex justify-end gap-2">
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
      <Dialog open={open} onClose={() => setOpen(false)} title={t('settings.users.setPasswordTitle', { name })}>
        <SetPasswordForm id={id} onDone={() => setOpen(false)} />
      </Dialog>
    </div>
  );
}
