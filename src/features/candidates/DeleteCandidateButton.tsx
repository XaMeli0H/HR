'use client';

import { Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ConfirmButton, FormError } from '@/components/ui';
import { deleteCandidateAction } from './actions';

/** Deletes after confirmation and returns to the list; shows the refusal otherwise. */
export function DeleteCandidateButton({ id, name }: { id: number; name: string }) {
  const t = useTranslations();
  const router = useRouter();
  const [error, setError] = useState<string>();

  async function remove() {
    const result = await deleteCandidateAction({ id });
    if (result.ok) router.push('/candidates');
    else setError(t(result.error));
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
