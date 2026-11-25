import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

/**
 * Plain table with consistent spacing; compose with Th / Td. A table wider than
 * its container scrolls horizontally inside its own box (never clipped): the box
 * can be focused and scrolled with the arrow keys, and shaded edges show that
 * more columns are hidden on that side (`.table-scroll` in globals.css).
 */
export function Table({ className, ...props }: ComponentProps<'table'>) {
  return (
    // tabIndex: a scrollable box must be reachable (and scrollable) by keyboard
    <div className="table-scroll" tabIndex={0}>
      <table className={cn('w-full border-collapse text-sm', className)} {...props} />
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

/** `actions`: a cell of row buttons; as narrow as its buttons, never wrapped or squeezed. */
export function Td({ className, actions, ...props }: ComponentProps<'td'> & { actions?: boolean }) {
  return (
    <td
      className={cn('border-b px-3 py-2 align-middle', actions && 'w-0 text-right whitespace-nowrap', className)}
      {...props}
    />
  );
}
