'use client';

import { SlidersHorizontal } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Button } from './Button';

/**
 * The secondary controls of a filter form (selects, apply, reset). From `sm` up
 * they are laid out in the form's own row as if this wrapper were not there; on a
 * phone they fold behind a "Filters" button so the list starts right below the
 * search field. Starts open when some of them are set (`activeCount`), so a
 * filtered list never hides why it is filtered.
 */
export function FilterToggle({ activeCount = 0, children }: { activeCount?: number; children: ReactNode }) {
  const t = useTranslations('common');
  const [open, setOpen] = useState(activeCount > 0);
  // A link that sets a filter (e.g. "show N hidden") opens the panel too.
  const [seenCount, setSeenCount] = useState(activeCount);
  if (activeCount !== seenCount) {
    setSeenCount(activeCount);
    if (activeCount > seenCount) setOpen(true);
  }
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        className="sm:hidden"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <SlidersHorizontal className="size-4" aria-hidden />
        {activeCount > 0 ? t('filtersActive', { count: activeCount }) : t('filters')}
      </Button>
      <div className={cn(open ? 'flex w-full flex-col gap-2' : 'hidden', 'sm:contents')}>{children}</div>
    </>
  );
}
