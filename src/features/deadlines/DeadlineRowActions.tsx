'use client';

import { Check, RotateCcw, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button, ConfirmButton } from '@/components/ui';
import { completeDeadlineAction, deleteDeadlineAction, reopenDeadlineAction } from './actions';

/** Mark done / reopen / delete of a manual deadline; a refusal is shown under the buttons. */
export function DeadlineRowActions({ id, done = false }: { id: number; done?: boolean }) {
  const t = useTranslations('deadlines');
  const tAll = useTranslations();
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  function run(action: typeof completeDeadlineAction) {
    startTransition(async () => {
      const result = await action({ id });
      setError(result.ok ? undefined : tAll(result.error));
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-1">
        {done ? (
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(reopenDeadlineAction)}>
            <RotateCcw className="size-4" aria-hidden />
            {t('reopen')}
          </Button>
        ) : (
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(completeDeadlineAction)}>
            <Check className="size-4" aria-hidden />
            {t('done')}
          </Button>
        )}
        <ConfirmButton
          size="sm"
          variant="ghost"
          message={t('deleteConfirm')}
          onConfirm={async () => {
            const result = await deleteDeadlineAction({ id });
            setError(result.ok ? undefined : tAll(result.error));
          }}
        >
          <Trash2 className="size-4" aria-hidden />
          <span className="sr-only">{t('delete')}</span>
        </ConfirmButton>
      </div>
      {error && <p className="text-danger w-max max-w-56 text-right text-xs whitespace-normal">{error}</p>}
    </div>
  );
}
