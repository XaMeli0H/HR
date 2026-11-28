'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ConfirmButton, Field, FormError, Select } from '@/components/ui';
import { useRoomId } from '@/components/shell/RoomContext';
import { CURRENCIES, type Currency } from '@/lib/money';
import { ROOM_FIELD } from '@/lib/room-field';
import { setBaseCurrencyAction } from './actions';

export function BaseCurrencyForm({ base }: { base: Currency }) {
  const t = useTranslations();
  const [currency, setCurrency] = useState(base);
  const [error, setError] = useState<string>();
  const roomId = useRoomId();

  async function save() {
    const result = await setBaseCurrencyAction({ currency, [ROOM_FIELD]: roomId });
    setError(result.ok ? undefined : t(result.error));
  }

  return (
    <div className="flex flex-col gap-2">
      <Field label={t('settings.currency.base')} htmlFor="base-currency" hint={t('settings.currency.baseHint')}>
        <div className="flex gap-2">
          <Select
            id="base-currency"
            value={currency}
            onChange={(e) => setCurrency(e.target.value as Currency)}
            className="w-28"
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
          <ConfirmButton
            variant="primary"
            confirmVariant="primary"
            disabled={currency === base}
            message={t('settings.currency.baseConfirm')}
            onConfirm={save}
          >
            {t('common.actions.save')}
          </ConfirmButton>
        </div>
      </Field>
      <FormError message={error} />
    </div>
  );
}
