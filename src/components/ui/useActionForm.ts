'use client';

import { useTranslations } from 'next-intl';
import { useState, useTransition, type FormEvent } from 'react';
import type { ActionResult } from '@/lib/action';

/**
 * Submits a form to a server action without React's automatic form reset, so
 * the typed values stay when the action returns an error. Errors come back
 * translated: `formError` and `fieldError(name)`.
 */
export function useActionForm<T>(
  action: (form: FormData) => Promise<ActionResult<T>>,
  onSuccess?: (data: T) => void,
) {
  const t = useTranslations();
  const [result, setResult] = useState<ActionResult<T> | null>(null);
  const [pending, startTransition] = useTransition();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(async () => {
      const next = await action(form);
      setResult(next);
      if (next.ok) onSuccess?.(next.data);
    });
  }

  const failed = result && !result.ok ? result : null;
  return {
    onSubmit,
    pending,
    result,
    formError: failed ? t(failed.error) : undefined,
    fieldError: (field: string) => {
      const key = failed?.fieldErrors?.[field];
      return key ? t(key) : undefined;
    },
  };
}
