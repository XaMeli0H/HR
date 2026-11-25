'use client';

import { useTranslations } from 'next-intl';
import { Button, Field, FormError, Input, useActionForm } from '@/components/ui';
import { login } from './actions';

export function LoginForm() {
  const t = useTranslations('auth');
  const { onSubmit, pending, formError } = useActionForm(login);

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <FormError message={formError} />
      <Field label={t('fields.login')} htmlFor="login">
        <Input id="login" name="login" autoComplete="username" required autoFocus />
      </Field>
      <Field label={t('fields.password')} htmlFor="password">
        <Input id="password" name="password" type="password" autoComplete="current-password" required />
      </Field>
      <Button type="submit" disabled={pending}>
        {t('login.submit')}
      </Button>
    </form>
  );
}
