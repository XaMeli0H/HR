'use client';

import { useTranslations } from 'next-intl';
import { Button, Field, FormError, Input, useActionForm } from '@/components/ui';
import { setup } from './actions';

export function SetupForm() {
  const t = useTranslations('auth');
  const { onSubmit, pending, formError, fieldError } = useActionForm(setup);

  return (
    // POST even before the page's scripts run: a plain GET would put the password in the address.
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
      <FormError message={formError} />
      <Field label={t('fields.name')} htmlFor="name" error={fieldError('name')}>
        <Input id="name" name="name" autoComplete="name" required autoFocus />
      </Field>
      <Field label={t('fields.login')} htmlFor="login" error={fieldError('login')}>
        <Input id="login" name="login" autoComplete="username" required />
      </Field>
      <Field label={t('fields.password')} htmlFor="password" error={fieldError('password')}>
        <Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
      </Field>
      <Button type="submit" disabled={pending}>
        {t('setup.submit')}
      </Button>
    </form>
  );
}
