'use client';

import { Ban, CircleStop, RotateCcw, Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, ConfirmButton, Dialog, Field, FormError, Input, useActionForm } from '@/components/ui';
import type { PlacementStatus } from '@/db/enums';
import { cancelPlacementAction, endPlacementAction, reopenPlacementAction, revertStartAction } from './actions';

function EndForm({ id, today, onDone }: { id: number; today: string; onDone: () => void }) {
  const t = useTranslations('placements');
  const tc = useTranslations('common');
  const { onSubmit, pending, formError, fieldError } = useActionForm(endPlacementAction, onDone);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <input type="hidden" name="id" value={id} />
      <FormError message={formError} />
      <Field label={t('fields.endDate')} htmlFor="placement-endDate" hint={t('endHint')} error={fieldError('endDate')}>
        <Input id="placement-endDate" name="endDate" type="date" required defaultValue={today} />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {tc('actions.cancel')}
        </Button>
        <Button type="submit" variant="danger" disabled={pending}>
          {t('end')}
        </Button>
      </div>
    </form>
  );
}

/**
 * "End" for a working placement, "cancel" for an agreement where the person never
 * started, "undo start of work" for a working placement (a mistaken move to working).
 */
export function PlacementActions({
  id,
  status,
  today,
}: {
  id: number;
  status: PlacementStatus;
  today: string;
}) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();

  async function run(action: typeof cancelPlacementAction) {
    const result = await action({ id });
    setError(result.ok ? undefined : t(result.error));
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex gap-2">
        {status === 'working' && (
          <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
            <CircleStop className="size-4" aria-hidden />
            {t('placements.end')}
          </Button>
        )}
        {status === 'working' && (
          <ConfirmButton size="sm" message={t('placements.revertStartConfirm')} onConfirm={() => run(revertStartAction)}>
            <Undo2 className="size-4" aria-hidden />
            {t('placements.revertStart')}
          </ConfirmButton>
        )}
        {status === 'agreed' && (
          <ConfirmButton size="sm" message={t('placements.cancelConfirm')} onConfirm={() => run(cancelPlacementAction)}>
            <Ban className="size-4" aria-hidden />
            {t('placements.cancel')}
          </ConfirmButton>
        )}
      </div>
      {error && <p className="text-danger w-max max-w-72 text-right text-xs whitespace-normal">{error}</p>}
      <Dialog open={open} onClose={() => setOpen(false)} title={t('placements.endTitle')}>
        <EndForm id={id} today={today} onDone={() => setOpen(false)} />
      </Dialog>
    </div>
  );
}

/** Undoes a mistaken end of a past placement: it becomes the current, working one again. */
export function ReopenPlacementButton({ id }: { id: number }) {
  const t = useTranslations();
  const [error, setError] = useState<string>();
  return (
    <div className="flex flex-col items-end gap-1">
      <ConfirmButton
        size="sm"
        confirmVariant="primary"
        message={t('placements.reopenConfirm')}
        onConfirm={async () => {
          const result = await reopenPlacementAction({ id });
          setError(result.ok ? undefined : t(result.error));
        }}
      >
        <RotateCcw className="size-4" aria-hidden />
        {t('placements.reopen')}
      </ConfirmButton>
      {error && <p className="text-danger w-max max-w-72 text-right text-xs whitespace-normal">{error}</p>}
    </div>
  );
}
