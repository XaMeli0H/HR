'use client';

import { Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ConfirmButton, FormError } from '@/components/ui';
import { deleteCandidateAction } from './actions';

/**
 * Deletes after confirmation. On success the action redirects to the list
 * itself; here we only show the refusal.
 */
export function DeleteCandidateButton({ id, name }: { id: number; name: string }) {
  const t = useTranslations();
  const [error, setError] = useState<string>();

  async function remove() {
    const result = await deleteCandidateAction({ id });
    // A redirect leaves no result to read; only a refusal comes back.
    if (result?.ok === false) setError(t(result.error));
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <ConfirmButton size="sm" variant="ghost" message={t('candidates.deleteConfirm', { name })} onConfirm={remove}>
        <Trash2 className="size-4" aria-hidden />
        {t('candidates.delete')}
      </ConfirmButton>
      <FormError message={error} />
    </div>
  );
}
