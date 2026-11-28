'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Dialog, Field, FormError, Input, useActionForm } from '@/components/ui';
import { setHostPasswordAction } from './actions';

function PasswordForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations();
  const { onSubmit, pending, formError, fieldError } = useActionForm(setHostPasswordAction, onDone);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <FormError message={formError} />
      <Field label={t('settings.users.newPassword')} htmlFor="host-password" error={fieldError('password')}>
        <Input id="host-password" name="password" type="password" autoComplete="new-password" minLength={8} required autoFocus />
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

/** The host changes their own password (employees' passwords are set inside their room). */
export function HostPasswordButton() {
  const t = useTranslations('rooms');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        {t('myPassword')}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('myPassword')}>
        <PasswordForm onDone={() => setOpen(false)} />
      </Dialog>
    </>
  );
}
