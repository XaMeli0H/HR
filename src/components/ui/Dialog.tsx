'use client';

import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, type ReactNode } from 'react';

type DialogProps = {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
};

/**
 * Modal on top of the native <dialog>; Esc and the close button call onClose.
 * Rendered in place, so it resets alignment and wrapping it would otherwise
 * inherit from where it is opened (a right-aligned, non-wrapping table cell).
 */
export function Dialog({ open, onClose, title, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const t = useTranslations('common.actions');

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      className="bg-bg text-fg m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg border p-0 text-left whitespace-normal shadow-xl backdrop:bg-black/40"
    >
      <header className="flex items-center justify-between gap-3 border-b px-4 py-3">
        <h2 className="text-base font-semibold">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('close')}
          className="text-muted hover:text-fg rounded p-1"
        >
          <X className="size-4" />
        </button>
      </header>
      <div className="p-4">{open && children}</div>
    </dialog>
  );
}
