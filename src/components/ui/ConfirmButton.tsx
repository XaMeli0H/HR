'use client';

import { useTranslations } from 'next-intl';
import { useState, useTransition, type ReactNode } from 'react';
import { Button, type ButtonVariant } from './Button';
import { Dialog } from './Dialog';

type ConfirmButtonProps = {
  children: ReactNode;
  /** Already translated question shown in the dialog. */
  message: ReactNode;
  onConfirm: () => void | Promise<void>;
  variant?: ButtonVariant;
  confirmVariant?: ButtonVariant;
  size?: 'sm' | 'md';
  disabled?: boolean;
};

/** A button that asks for confirmation before running onConfirm. */
export function ConfirmButton({
  children,
  message,
  onConfirm,
  variant = 'secondary',
  confirmVariant = 'danger',
  size,
  disabled,
}: ConfirmButtonProps) {
  const t = useTranslations('common');
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  function confirm() {
    startTransition(async () => {
      await onConfirm();
      setOpen(false);
    });
  }

  return (
    <>
      <Button variant={variant} size={size} disabled={disabled} onClick={() => setOpen(true)}>
        {children}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('confirmTitle')}>
        <p className="text-sm">{message}</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setOpen(false)}>
            {t('actions.cancel')}
          </Button>
          <Button variant={confirmVariant} onClick={confirm} disabled={pending}>
            {t('actions.confirm')}
          </Button>
        </div>
      </Dialog>
    </>
  );
}
