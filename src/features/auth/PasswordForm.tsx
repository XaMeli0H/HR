'use client';

import { useTranslations } from 'next-intl';
import { Button, Field, FormError, Input, useActionForm } from '@/components/ui';
import { setPasswordByLink } from './actions';

/** The person's own password, set by the link from a letter. */
export function PasswordForm({ token, login }: { token: string; login: string }) {
  const t = useTranslations('auth');
  const { onSubmit, pending, formError, fieldError } = useActionForm(setPasswordByLink);

  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
      <FormError message={formError} />
      <input type="hidden" name="token" value={token} />
      <Field label={t('fields.login')} htmlFor="login">
        <Input id="login" value={login} autoComplete="username" readOnly />
      </Field>
      <Field label={t('fields.newPassword')} htmlFor="password" error={fieldError('password')}>
        <Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} maxLength={256} required autoFocus />
      </Field>
      <Button type="submit" disabled={pending}>
        {t('password.submit')}
      </Button>
    </form>
  );
}
