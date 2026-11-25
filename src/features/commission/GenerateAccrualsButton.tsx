'use client';

import { Calculator } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui';
import { generateAccrualsAction } from './actions';

/** "Accrue up to the current month" for one placement, or for all when no id is given. */
export function GenerateAccrualsButton({ placementId }: { placementId?: number }) {
  const t = useTranslations();
  const [message, setMessage] = useState<{ text: string; failed: boolean }>();
  const [pending, startTransition] = useTransition();

  function generate() {
    startTransition(async () => {
      const result = await generateAccrualsAction({ placementId });
      setMessage(
        result.ok
          ? { text: t('commission.generated', { count: result.data.count }), failed: false }
          : { text: t(result.error), failed: true },
      );
    });
  }

  return (
    <div className="flex items-center gap-2">
      {message && <span className={message.failed ? 'text-danger text-xs' : 'text-muted text-xs'}>{message.text}</span>}
      <Button size="sm" onClick={generate} disabled={pending}>
        <Calculator className="size-4" aria-hidden />
        {t('commission.generate')}
      </Button>
    </div>
  );
}
