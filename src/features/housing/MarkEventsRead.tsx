'use client';

import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useTransition } from 'react';
import { Button } from '@/components/ui';
import { markEventsReadAction } from './actions';

export function MarkEventsRead() {
  const t = useTranslations('housing');
  const [pending, startTransition] = useTransition();
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          await markEventsReadAction({});
        })
      }
    >
      <Check className="size-4" aria-hidden />
      {t('events.markRead')}
    </Button>
  );
}
