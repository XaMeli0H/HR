import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

const VARIANTS = {
  primary: 'bg-accent text-accent-fg hover:opacity-90',
  secondary: 'border bg-bg text-fg hover:bg-surface-hover',
  ghost: 'text-fg hover:bg-surface-hover',
  danger: 'bg-danger text-white hover:opacity-90',
} as const;

const SIZES = {
  // A finger needs a bit more than a mouse: one step taller below `sm`.
  sm: 'h-9 sm:h-8 px-2.5 text-sm gap-1.5',
  md: 'h-10 sm:h-9 px-3.5 text-sm gap-2',
} as const;

export type ButtonVariant = keyof typeof VARIANTS;

export function buttonClass(variant: ButtonVariant = 'primary', size: keyof typeof SIZES = 'md') {
  return cn(
    'inline-flex items-center justify-center rounded-md font-medium whitespace-nowrap',
    // A press is felt: the button gives a little under the finger.
    'transition-[color,background-color,border-color,opacity,scale] duration-150 ease-out active:scale-[0.97]',
    'disabled:pointer-events-none disabled:opacity-50',
    VARIANTS[variant],
    SIZES[size],
  );
}

type ButtonProps = ComponentProps<'button'> & {
  variant?: ButtonVariant;
  size?: keyof typeof SIZES;
};

export function Button({ variant, size, className, type = 'button', ...props }: ButtonProps) {
  return <button type={type} className={cn(buttonClass(variant, size), className)} {...props} />;
}
