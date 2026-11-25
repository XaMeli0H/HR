'use client';

import { Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ConfirmButton } from '@/components/ui';
import { deleteExpenseAction, deleteReimbursementAction } from './actions';

/** Deletes an expense or a reimbursement after confirmation; a refusal is shown under the button. */
export function DeleteRecordButton({ kind, id }: { kind: 'expense' | 'reimbursement'; id: number }) {
  const t = useTranslations();
  const [error, setError] = useState<string>();

  async function remove() {
    const result = await (kind === 'expense' ? deleteExpenseAction : deleteReimbursementAction)({ id });
    setError(result.ok ? undefined : t(result.error));
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <ConfirmButton
        size="sm"
        variant="ghost"
        message={kind === 'expense' ? t('expenses.deleteConfirm') : t('expenses.reimbursements.deleteConfirm')}
        onConfirm={remove}
      >
        <Trash2 className="size-4" aria-hidden />
        <span className="sr-only">{t('expenses.delete')}</span>
      </ConfirmButton>
      {error && <p className="text-danger w-max max-w-56 text-right text-xs whitespace-normal">{error}</p>}
    </div>
  );
}
