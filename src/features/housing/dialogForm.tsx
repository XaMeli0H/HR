import { Plus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button, Dialog, FormError, useActionForm } from '@/components/ui';
import type { ButtonVariant } from '@/components/ui/Button';
import type { ActionResult } from '@/lib/action';

/*
 * Dialog forms of the housing pages. No 'use client' here: only client components import
 * this, and its props (callbacks, render functions) never cross from the server.
 */

export type FieldError = (name: string) => string | undefined;

/**
 * A form posted to a server action. `onDone` gets the action's result; when it is absent the
 * form just tells its dialog to close.
 */
export function ActionForm<T>({
  action,
  onDone,
  submitLabel,
  children,
}: {
  action: (form: FormData) => Promise<ActionResult<T>>;
  onDone: (data: T) => void;
  submitLabel: ReactNode;
  children: (fieldError: FieldError) => ReactNode;
}) {
  const { onSubmit, pending, formError, fieldError } = useActionForm(action, onDone);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <FormError message={formError} />
      {children(fieldError)}
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/** A button that opens a dialog with one form. */
export function DialogButton({
  label,
  title,
  variant = 'secondary',
  icon = true,
  children,
}: {
  label: ReactNode;
  title: ReactNode;
  variant?: ButtonVariant;
  icon?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <Button variant={variant} size="sm" onClick={() => setOpen(true)}>
        {icon && <Plus className="size-4" aria-hidden />}
        {label}
      </Button>
      <Dialog open={open} onClose={close} title={title}>
        {open && children(close)}
      </Dialog>
    </>
  );
}
