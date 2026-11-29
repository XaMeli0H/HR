import { useTranslations } from 'next-intl';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

/**
 * Plain table with consistent spacing; compose with Th / Td. A table wider than
 * its container scrolls horizontally inside its own box (never clipped): the box
 * can be focused and scrolled with the arrow keys, and shaded edges show that
 * more columns are hidden on that side (`.table-scroll` in globals.css).
 * Works in server and client components (next-intl's useTranslations supports both).
 *
 * On a phone (below `sm`) the table is shown as cards, one per row, unless
 * `stack={false}` (a narrow table that fits as it is): each cell becomes a line
 * with its `label` (<Td label>) on the left (`.table-stack` in globals.css).
 */
export function Table({
  className,
  label,
  stack = true,
  ...props
}: ComponentProps<'table'> & { label?: string; stack?: boolean }) {
  const t = useTranslations('common');
  return (
    // A focusable region (reachable and scrollable by keyboard) needs a role and a name;
    // `label` names the table more specifically than the generic one.
    <div className="table-scroll" tabIndex={0} role="region" aria-label={label ?? t('tableRegion')}>
      <table className={cn('w-full border-collapse text-sm', stack && 'table-stack', className)} {...props} />
    </div>
  );
}

export function Th({ className, ...props }: ComponentProps<'th'>) {
  return (
    <th
      className={cn('text-muted border-b px-3 py-2 text-left text-xs font-medium uppercase', className)}
      {...props}
    />
  );
}

/**
 * `actions`: a cell of row buttons; as narrow as its buttons, never wrapped or squeezed.
 * `label`: the column name, shown next to the value when the table is a card on a phone;
 * leave it out for the cell that names the row (it becomes the card's heading).
 */
export function Td({
  className,
  actions,
  label,
  ...props
}: ComponentProps<'td'> & { actions?: boolean; label?: string }) {
  return (
    <td
      data-label={label}
      data-actions={actions ? '' : undefined}
      className={cn('border-b px-3 py-2 align-middle', actions && 'w-0 text-right whitespace-nowrap', className)}
      {...props}
    />
  );
}
