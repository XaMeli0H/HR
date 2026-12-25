'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { isAppNavigationClick } from '@/lib/nav-click';

/** A click that led nowhere (a redirect back to the same address) must not leave the bar hanging. */
const GIVE_UP_MS = 12_000;
/** The bar only becomes visible after this long (see `.nav-progress` in globals.css). */
const SHOWN_AFTER_MS = 150;

/**
 * The thin bar along the top edge between a click on a link and the new page: the page
 * on the screen stays as it is until the next one is ready, and the bar says "working".
 * Driven through a data attribute, so it never re-renders anything.
 */
export function NavProgress() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const bar = useRef<HTMLDivElement>(null);
  const startedAt = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (!isAppNavigationClick(event) || !bar.current) return;
      startedAt.current = performance.now();
      bar.current.dataset.state = 'loading';
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        startedAt.current = null;
        if (bar.current) bar.current.dataset.state = 'idle';
      }, GIVE_UP_MS);
    }
    document.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      clearTimeout(timer.current);
    };
  }, []);

  // The address changed: the new page is on the screen.
  useEffect(() => {
    const started = startedAt.current;
    startedAt.current = null;
    clearTimeout(timer.current);
    if (started === null || !bar.current) return;
    // A page that opened before the bar became visible gets no "done" flash either.
    bar.current.dataset.state = performance.now() - started > SHOWN_AFTER_MS ? 'done' : 'idle';
  }, [pathname, search]);

  return <div ref={bar} className="nav-progress" data-state="idle" aria-hidden />;
}
