import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

export const controlClass =
  'w-full rounded-md border bg-bg px-3 py-1.5 text-base sm:text-sm text-fg placeholder:text-muted ' +
  'transition-[border-color,box-shadow] duration-150 focus:border-accent focus:ring-3 focus:ring-accent-soft focus:outline-none ' +
  'aria-[invalid=true]:border-danger disabled:opacity-60';

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input className={cn(controlClass, 'h-10 sm:h-9', className)} {...props} />;
}
