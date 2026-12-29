'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui';
import { cn } from '@/lib/cn';
import { isLongAdvert } from './advert';

/** The text of an advert as it came; a long one is folded until asked for. */
export function AdvertText({ text }: { text: string }) {
  const t = useTranslations('search.item');
  const [open, setOpen] = useState(false);
  const long = isLongAdvert(text);

  return (
    <div>
      <p className={cn('max-w-prose text-sm wrap-anywhere whitespace-pre-wrap', long && !open && 'line-clamp-8')}>{text}</p>
      {long && (
        <Button variant="ghost" size="sm" className="mt-1" aria-expanded={open} onClick={() => setOpen(!open)}>
          {t(open ? 'collapse' : 'showFull')}
        </Button>
      )}
    </div>
  );
}
