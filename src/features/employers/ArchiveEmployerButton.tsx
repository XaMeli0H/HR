'use client';

import { Archive, ArchiveRestore } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button, ConfirmButton, FormError } from '@/components/ui';
import { archiveEmployerAction, unarchiveEmployerAction } from './actions';

/** Archives after confirmation (open vacancies get closed), or brings an archived employer back. */
export function ArchiveEmployerButton({ id, name, archived }: { id: number; name: string; archived: boolean }) {
  const t = useTranslations();
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  async function archive() {
    const result = await archiveEmployerAction({ id });
    setError(result.ok ? undefined : t(result.error));
  }

  function unarchive() {
    startTransition(async () => {
      const result = await unarchiveEmployerAction({ id });
      setError(result.ok ? undefined : t(result.error));
    });
  }

  return (
    <div className="flex flex-col items-end gap-2">
      {archived ? (
        <Button size="sm" variant="secondary" disabled={pending} onClick={unarchive}>
          <ArchiveRestore className="size-4" aria-hidden />
          {t('employers.unarchive')}
        </Button>
      ) : (
        <ConfirmButton
          size="sm"
          variant="secondary"
          confirmVariant="primary"
          message={t('employers.archiveConfirm', { name })}
          onConfirm={archive}
        >
          <Archive className="size-4" aria-hidden />
          {t('employers.archive')}
        </ConfirmButton>
      )}
      <FormError message={error} />
    </div>
  );
}
