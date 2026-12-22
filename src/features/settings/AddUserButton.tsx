'use client';

import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Dialog, Field, FormError, Input, useActionForm } from '@/components/ui';
import { createUserAction } from './actions';
import { DUTIES } from './people';

function AddUserForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations();
  const { onSubmit, pending, formError, fieldError } = useActionForm(createUserAction, onDone);

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <FormError message={formError} />
      <Field label={t('settings.users.name')} htmlFor="user-name" error={fieldError('name')}>
        <Input id="user-name" name="name" required autoFocus />
      </Field>
      <Field label={t('settings.users.login')} htmlFor="user-login" error={fieldError('login')}>
        <Input id="user-login" name="login" autoComplete="off" required />
      </Field>
      <Field label={t('settings.users.password')} htmlFor="user-password" error={fieldError('password')}>
        <Input id="user-password" name="password" type="password" autoComplete="new-password" minLength={8} required />
      </Field>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t('settings.users.duties')}</legend>
        {DUTIES.map((duty) => (
          <label key={duty} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name={duty} value="1" className="accent-accent size-4" />
            {t(`settings.users.${duty}`)}
          </label>
        ))}
      </fieldset>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t('common.actions.cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {t('common.actions.add')}
        </Button>
      </div>
    </form>
  );
}

export function AddUserButton() {
  const t = useTranslations('settings.users');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden />
        {t('add')}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('add')}>
        <AddUserForm onDone={() => setOpen(false)} />
      </Dialog>
    </>
  );
}
