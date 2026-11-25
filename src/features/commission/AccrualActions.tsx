'use client';

import { CircleCheck, Pencil, Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button, Dialog, Field, FormError, Input, useActionForm } from '@/components/ui';
import type { AccrualStatus } from '@/db/enums';
import { minorToInput, type Currency } from '@/lib/money';
import { markReceivedAction, unmarkReceivedAction, updateAccrualAction } from './actions';

type Accrual = { id: number; status: AccrualStatus; baseMinor: number; currency: Currency };
type Mode = 'base' | 'received' | null;

function BaseForm({ accrual, onDone }: { accrual: Accrual; onDone: () => void }) {
  const t = useTranslations('commission');
  const tc = useTranslations('common');
  const { onSubmit, pending, formError, fieldError } = useActionForm(updateAccrualAction, onDone);
  const id = `accrual-${accrual.id}-base`;
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <input type="hidden" name="id" value={accrual.id} />
      <FormError message={formError} />
      <Field
        label={`${t('fields.base')}, ${accrual.currency}`}
        htmlFor={id}
        hint={t('editBaseHint')}
        error={fieldError('base')}
      >
        <Input
          id={id}
          name="base"
          inputMode="decimal"
          autoComplete="off"
          required
          defaultValue={minorToInput(accrual.baseMinor)}
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {tc('actions.cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {tc('actions.save')}
        </Button>
      </div>
    </form>
  );
}

function ReceivedForm({ accrual, today, onDone }: { accrual: Accrual; today: string; onDone: () => void }) {
  const t = useTranslations('commission');
  const tc = useTranslations('common');
  const { onSubmit, pending, formError, fieldError } = useActionForm(markReceivedAction, onDone);
  const id = `accrual-${accrual.id}-receivedAt`;
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <input type="hidden" name="id" value={accrual.id} />
      <FormError message={formError} />
      <Field label={t('fields.receivedAt')} htmlFor={id} error={fieldError('receivedAt')}>
        <Input id={id} name="receivedAt" type="date" required defaultValue={today} />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {tc('actions.cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {t('markReceived')}
        </Button>
      </div>
    </form>
  );
}

/** Row actions of an accrual: correct the base and mark received, or undo the mark. */
export function AccrualActions({ accrual, today }: { accrual: Accrual; today: string }) {
  const t = useTranslations();
  const [mode, setMode] = useState<Mode>(null);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const close = () => setMode(null);

  function undo() {
    startTransition(async () => {
      const result = await unmarkReceivedAction({ id: accrual.id });
      setError(result.ok ? undefined : t(result.error));
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex justify-end gap-1">
        {accrual.status === 'accrued' ? (
          <>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setMode('base')}
              aria-label={t('commission.editBase')}
              title={t('commission.editBase')}
            >
              <Pencil className="size-4" aria-hidden />
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setMode('received')}>
              <CircleCheck className="size-4" aria-hidden />
              {t('commission.markReceived')}
            </Button>
          </>
        ) : (
          <Button size="sm" variant="ghost" onClick={undo} disabled={pending}>
            <Undo2 className="size-4" aria-hidden />
            {t('commission.unmark')}
          </Button>
        )}
      </div>
      {error && <p className="text-danger w-max max-w-56 text-right text-xs whitespace-normal">{error}</p>}
      <Dialog open={mode === 'base'} onClose={close} title={t('commission.editBase')}>
        <BaseForm accrual={accrual} onDone={close} />
      </Dialog>
      <Dialog open={mode === 'received'} onClose={close} title={t('commission.markReceived')}>
        <ReceivedForm accrual={accrual} today={today} onDone={close} />
      </Dialog>
    </div>
  );
}
