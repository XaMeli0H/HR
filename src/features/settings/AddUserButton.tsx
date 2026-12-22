'use client';

import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Dialog, Field, FormError, Input, useActionForm } from '@/components/ui';
import { inviteUserAction } from './actions';
import type { InviteResult } from './inviteMail';
import { InviteNotice } from './InviteNotice';
import { DUTIES } from './people';

function AddUserForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations();
  const [invite, setInvite] = useState<InviteResult | null>(null);
  const { onSubmit, pending, formError, fieldError } = useActionForm(inviteUserAction, setInvite);

  if (invite) return <InviteNotice invite={invite} onDone={onDone} />;

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <FormError message={formError} />
      <Field label={t('settings.users.name')} htmlFor="user-name" error={fieldError('name')}>
        <Input id="user-name" name="name" required autoFocus />
      </Field>
      <Field label={t('settings.users.email')} htmlFor="user-email" error={fieldError('email')}>
        <Input id="user-email" name="email" type="email" maxLength={254} autoComplete="off" required />
      </Field>
      <p className="text-muted text-xs">{t('settings.users.inviteHint')}</p>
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
          {t('settings.users.invite')}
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
