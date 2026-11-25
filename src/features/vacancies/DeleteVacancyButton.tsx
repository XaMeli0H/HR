'use client';

import { Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ConfirmButton, FormError } from '@/components/ui';
import { deleteVacancyAction } from './actions';

/** Deletes after confirmation and returns to the list; shows the refusal otherwise. */
export function DeleteVacancyButton({ id, title }: { id: number; title: string }) {
  const t = useTranslations();
  const router = useRouter();
  const [error, setError] = useState<string>();

  async function remove() {
    const result = await deleteVacancyAction({ id });
    if (result.ok) router.push('/vacancies');
    else setError(t(result.error));
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <ConfirmButton size="sm" variant="ghost" message={t('vacancies.deleteConfirm', { title })} onConfirm={remove}>
        <Trash2 className="size-4" aria-hidden />
        {t('vacancies.delete')}
      </ConfirmButton>
      <FormError message={error} />
    </div>
  );
}
