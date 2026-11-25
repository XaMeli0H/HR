'use client';

import { Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ConfirmButton } from '@/components/ui';
import { deleteDocumentAction } from './actions';

/** Deletes a document (row and file) after confirmation; a refusal is shown under the button. */
export function DeleteDocumentButton({ id, fileName }: { id: number; fileName: string }) {
  const t = useTranslations();
  const [error, setError] = useState<string>();

  async function remove() {
    const result = await deleteDocumentAction({ id });
    setError(result.ok ? undefined : t(result.error));
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <ConfirmButton
        size="sm"
        variant="ghost"
        message={t('documents.deleteConfirm', { name: fileName })}
        onConfirm={remove}
      >
        <Trash2 className="size-4" aria-hidden />
        <span className="sr-only">{t('documents.delete')}</span>
      </ConfirmButton>
      {error && <p className="text-danger w-max max-w-56 text-right text-xs whitespace-normal">{error}</p>}
    </div>
  );
}
