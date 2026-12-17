'use client';

import { useTranslations } from 'next-intl';
import { Badge, Button, Field, Input, useActionForm } from '@/components/ui';
import { setStaleDaysAction } from './actions';

export function StaleDaysForm({ days }: { days: number }) {
  const t = useTranslations();
  const { onSubmit, pending, result, formError, fieldError } = useActionForm(setStaleDaysAction);

  return (
    <form onSubmit={onSubmit} className="flex items-end gap-2">
      <Field
        label={t('settings.candidates.staleDays')}
        htmlFor="stale-days"
        hint={t('settings.candidates.staleDaysHint')}
        error={fieldError('days') ?? formError}
        className="flex-1"
      >
        <Input
          id="stale-days"
          name="days"
          type="number"
          inputMode="numeric"
          min={1}
          max={365}
          step={1}
          defaultValue={days}
          aria-invalid={result?.ok === false || undefined}
          required
        />
      </Field>
      <div className="flex h-9 items-center gap-2 self-end">
        {result?.ok && <Badge tone="success">{t('common.saved')}</Badge>}
        <Button type="submit" variant="secondary" disabled={pending}>
          {t('common.actions.save')}
        </Button>
      </div>
    </form>
  );
}
