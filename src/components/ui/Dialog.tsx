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
 * On a phone it is a sheet along the bottom edge, full width.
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
      className="modal bg-bg text-fg m-auto max-h-[calc(100dvh-2rem)] w-[min(32rem,calc(100vw-2rem))] rounded-lg border p-0 text-left whitespace-normal [overflow-wrap:normal] shadow-xl backdrop:bg-black/40 max-sm:mb-0 max-sm:max-h-[92dvh] max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0"
    >
      <header className="bg-bg sticky top-0 z-10 flex items-center justify-between gap-3 border-b px-4 py-3">
        <h2 className="text-base font-semibold">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('close')}
          className="text-muted hover:text-fg hover:bg-surface-hover -m-1 rounded p-2 transition-colors"
        >
          <X className="size-5 sm:size-4" />
        </button>
      </header>
      <div className="p-4">{open && children}</div>
    </dialog>
  );
}
