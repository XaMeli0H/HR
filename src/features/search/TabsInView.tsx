'use client';

import { usePathname } from 'next/navigation';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { tabScrollLeft } from './tabScroll';

/**
 * On a phone the tabs of the search do not fit, and the open one may stand beyond the edge: it is
 * brought into view. Only the strip is moved — `scrollIntoView` would scroll the page too.
 */
export function TabsInView({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const box = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const nav = box.current?.querySelector('nav');
    // The strip is positioned, so the offset of a tab is counted within it.
    const tab = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !tab) return;
    nav.scrollLeft = tabScrollLeft({
      width: nav.clientWidth,
      start: tab.offsetLeft,
      tabWidth: tab.offsetWidth,
      scrollLeft: nav.scrollLeft,
    });
  }, [pathname]);

  return <div ref={box}>{children}</div>;
}
