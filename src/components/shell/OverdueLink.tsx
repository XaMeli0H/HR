'use client';

import { CalendarClock } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/cn';

/**
 * How many deadlines are overdue, as a link to them; nothing when there are none.
 * For a bar shown while the menu, which carries the same count on its deadlines item, is out of sight.
 */
export function OverdueLink({ count, className }: { count: number; className?: string }) {
  const t = useTranslations('nav');
  if (count <= 0) return null;
  return (
    <Link
      href="/deadlines"
      className={cn(
        'text-danger hover:bg-surface-hover flex items-center gap-1 rounded-md text-sm font-medium',
        className,
      )}
    >
      <CalendarClock className="size-5" aria-hidden />
      <span aria-hidden>{count}</span>
      <span className="sr-only">{t('overdue', { count })}</span>
    </Link>
  );
}
