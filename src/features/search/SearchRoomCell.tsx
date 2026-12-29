'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge, Button, ConfirmButton, Dialog, Field, FormError, Input, useActionForm } from '@/components/ui';
import { setRoomSearchAction, wipeRoomSearchAction } from './hostActions';
import type { LimitState } from './money';

type SearchRoomCellProps = {
  id: number;
  name: string;
  enabled: boolean;
  monthlyLimitUsd: number | null;
  /** The month's spending and the limit, already written as money. */
  spent: string;
  limit: string;
  state: LimitState;
  /** there is something to erase */
  collected: boolean;
};

function SettingsForm({
  id,
  enabled,
  monthlyLimitUsd,
  onDone,
}: Pick<SearchRoomCellProps, 'id' | 'enabled' | 'monthlyLimitUsd'> & { onDone: () => void }) {
  const t = useTranslations();
  const { onSubmit, pending, formError, fieldError } = useActionForm(setRoomSearchAction, onDone);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <input type="hidden" name="id" value={id} />
      <FormError message={formError} />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="enabled" defaultChecked={enabled} className="accent-accent size-4" />
        {t('search.host.enabled')}
      </label>
      <Field
        label={t('search.host.limit')}
        htmlFor={`search-limit-${id}`}
        hint={t('search.host.limitHint')}
        error={fieldError('monthlyLimitUsd')}
      >
        {/* A text field: a number field would send nothing for a mistyped limit. */}
        <Input
          id={`search-limit-${id}`}
          name="monthlyLimitUsd"
          inputMode="numeric"
          autoComplete="off"
          defaultValue={monthlyLimitUsd ?? ''}
          aria-invalid={fieldError('monthlyLimitUsd') ? true : undefined}
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t('common.actions.cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {t('common.actions.save')}
        </Button>
      </div>
    </form>
  );
}

/** The search of one room on the host's page: its state, the month's spending and the settings window. */
export function SearchRoomCell({ id, name, enabled, monthlyLimitUsd, spent, limit, state, collected }: SearchRoomCellProps) {
  const t = useTranslations('search.host');
  // Errors of the action come as full keys.
  const tRoot = useTranslations();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string>();

  async function wipe() {
    const result = await wipeRoomSearchAction({ id });
    setError(result.ok ? undefined : tRoot(result.error));
  }

  return (
    <div className="flex flex-col items-start gap-1 max-sm:items-end">
      <Badge tone={enabled ? 'success' : 'neutral'}>{enabled ? t('on') : t('off')}</Badge>
      {enabled && <span className="text-muted text-xs">{t('spent', { spent, limit })}</span>}
      {enabled && state === 'near' && <Badge tone="warning">{t('near')}</Badge>}
      {enabled && state === 'reached' && <Badge tone="danger">{t('reached')}</Badge>}
      <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
        {t('configure')}
      </Button>
      {/* Outside the settings window: closing a dialog inside it would close the window too. */}
      {collected && (
        <ConfirmButton size="sm" message={t('wipeConfirm', { name })} onConfirm={wipe}>
          {t('wipe')}
        </ConfirmButton>
      )}
      {error && <p className="text-danger w-max max-w-40 text-xs whitespace-normal max-sm:text-right">{error}</p>}
      <Dialog open={editing} onClose={() => setEditing(false)} title={t('title', { name })}>
        <SettingsForm id={id} enabled={enabled} monthlyLimitUsd={monthlyLimitUsd} onDone={() => setEditing(false)} />
      </Dialog>
    </div>
  );
}
