'use client';

import { useTranslations } from 'next-intl';
import { Badge, Button, Field, Input, useActionForm } from '@/components/ui';
import { formatRate, type Currency } from '@/lib/money';
import { setRateAction } from './actions';

type RateFormProps = { currency: Currency; base: Currency; rateMicro: number };

export function RateForm({ currency, base, rateMicro }: RateFormProps) {
  const t = useTranslations();
  const { onSubmit, pending, result, formError, fieldError } = useActionForm(setRateAction);
  const id = `rate-${currency}`;

  return (
    <form onSubmit={onSubmit} className="flex items-end gap-2">
      <input type="hidden" name="currency" value={currency} />
      <Field
        label={t('settings.currency.rateLabel', { currency, base })}
        htmlFor={id}
        error={fieldError('rate') ?? formError}
        className="flex-1"
      >
        <Input
          id={id}
          name="rate"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={rateMicro > 0 ? formatRate(rateMicro) : ''}
          aria-invalid={result?.ok === false || undefined}
          required
        />
      </Field>
      <div className="flex h-9 items-center gap-2 self-end">
        {rateMicro === 0 && <Badge tone="warning">{t('settings.currency.notSet')}</Badge>}
        {result?.ok && <Badge tone="success">{t('common.saved')}</Badge>}
        <Button type="submit" variant="secondary" disabled={pending}>
          {t('common.actions.save')}
        </Button>
      </div>
    </form>
  );
}
