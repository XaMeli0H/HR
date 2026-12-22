'use client';

import { useTranslations } from 'next-intl';
import { Button, Field, FormError, Input, useActionForm } from '@/components/ui';
import { forgot } from './actions';

export function ForgotForm() {
  const t = useTranslations('auth');
  const { onSubmit, pending, formError, fieldError, result } = useActionForm(forgot);
  if (result?.ok) return <p role="status" className="text-sm">{t('forgot.sent')}</p>;

  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
      <p className="text-muted text-sm">{t('forgot.description')}</p>
      <FormError message={formError} />
      <Field label={t('fields.email')} htmlFor="email" error={fieldError('email')}>
        <Input id="email" name="email" type="email" autoComplete="username" required autoFocus />
      </Field>
      <Button type="submit" disabled={pending}>
        {t('forgot.submit')}
      </Button>
    </form>
  );
}
