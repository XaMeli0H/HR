'use client';

import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Dialog, Field, FormError, Input, useActionForm } from '@/components/ui';
import { createHostAction } from './actions';

function AddHostForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations();
  const { onSubmit, pending, formError, fieldError } = useActionForm(createHostAction, onDone);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <p className="text-muted text-sm">{t('rooms.hosts.addHint')}</p>
      <FormError message={formError} />
      <Field label={t('settings.users.name')} htmlFor="host-name" error={fieldError('name')}>
        <Input id="host-name" name="name" required autoFocus />
      </Field>
      <Field label={t('settings.users.login')} htmlFor="host-login" error={fieldError('login')}>
        <Input id="host-login" name="login" autoComplete="off" required />
      </Field>
      <Field label={t('settings.users.password')} htmlFor="host-new-password" error={fieldError('password')}>
        <Input id="host-new-password" name="password" type="password" autoComplete="new-password" minLength={8} required />
      </Field>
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

/** A host adds another host (same rights: all rooms). */
export function AddHostButton() {
  const t = useTranslations('rooms.hosts');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden />
        {t('add')}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('add')}>
        <AddHostForm onDone={() => setOpen(false)} />
      </Dialog>
    </>
  );
}
