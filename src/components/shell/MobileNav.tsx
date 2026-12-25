'use client';

import { CalendarClock, Menu, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Sidebar } from './Sidebar';

type MobileNavProps = {
  appName: string;
  roomName: string;
  overdueCount: number;
  /** User controls (theme, scale, language, rooms, sign out), rendered on the server. */
  children: ReactNode;
};

/**
 * Phone-sized shell: a slim sticky bar with the menu button, and the menu itself
 * as a drawer on top of the native modal <dialog> (focus stays inside, Esc closes).
 * Following a link or tapping the shade closes it. Hidden from `md` up, where the
 * sidebar and the top bar are shown instead (the drawer itself is not hidden there:
 * a modal left open while the window grows must stay visible to be closable).
 */
export function MobileNav({ appName, roomName, overdueCount, children }: MobileNavProps) {
  const t = useTranslations('nav');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  // Any route change closes the drawer, also one without a tap on its links (swipe back).
  const pathname = usePathname();
  const [shownFor, setShownFor] = useState(pathname);
  if (pathname !== shownFor) {
    setShownFor(pathname);
    setOpen(false);
  }

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  function closeOnLinkOrShade(e: MouseEvent<HTMLDialogElement>) {
    const target = e.target as HTMLElement;
    if (target === e.currentTarget || target.closest('a')) setOpen(false);
  }

  return (
    <>
      <header className="bg-bg sticky top-0 z-30 flex items-center gap-1 border-b px-2 py-1.5 md:hidden">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={t('openMenu')}
          aria-expanded={open}
          aria-haspopup="dialog"
          className="hover:bg-surface-hover rounded-md p-2 transition-[background-color,scale] duration-150 active:scale-95"
        >
          <Menu className="size-5" aria-hidden />
        </button>
        <Link href="/" className="min-w-0 flex-1 leading-tight">
          <span className="text-accent block font-semibold">{appName}</span>
          <span className="text-muted block truncate text-xs">{roomName}</span>
        </Link>
        {overdueCount > 0 && (
          <Link
            href="/deadlines"
            className="text-danger hover:bg-surface-hover flex items-center gap-1 rounded-md p-2 text-sm font-medium"
          >
            <CalendarClock className="size-5" aria-hidden />
            <span aria-hidden>{overdueCount}</span>
            <span className="sr-only">{t('overdue', { count: overdueCount })}</span>
          </Link>
        )}
      </header>
      <dialog
        ref={ref}
        onClose={() => setOpen(false)}
        onClick={closeOnLinkOrShade}
        aria-label={t('menu')}
        className="drawer bg-surface text-fg m-0 h-dvh max-h-none w-[min(18rem,85vw)] max-w-none border-r p-0 backdrop:bg-black/40"
      >
        <div className="flex h-full flex-col gap-3 overflow-y-auto overscroll-contain p-3">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1 px-2.5">
              <p className="text-accent font-semibold">{appName}</p>
              <p className="text-muted truncate text-xs">{roomName}</p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={t('closeMenu')}
              className="text-muted hover:text-fg hover:bg-surface-hover rounded-md p-2"
            >
              <X className="size-5" aria-hidden />
            </button>
          </div>
          <Sidebar overdueCount={overdueCount} vertical />
          <div className="mt-auto border-t pt-3">{children}</div>
        </div>
      </dialog>
    </>
  );
}
