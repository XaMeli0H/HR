'use client';

import { usePathname } from 'next/navigation';
import { useLayoutEffect, useRef, type ReactNode } from 'react';

/**
 * A new page eases in (a short fade and a small rise) instead of snapping into place.
 * Nothing is remounted, so forms and open panels keep their state; the first page of a
 * visit is not animated (it is already on the screen), nor is a change of filters or
 * of the list page (same address, other query). Off with "reduce motion".
 */
export function PageTransition({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef(pathname);

  useLayoutEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    const el = box.current;
    if (!el?.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    el.animate(
      [
        { opacity: 0, transform: 'translateY(6px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  }, [pathname]);

  return <div ref={box}>{children}</div>;
}
