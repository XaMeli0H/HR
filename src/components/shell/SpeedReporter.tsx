'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import type { PageTimingKind } from '@/db/enums';

function send(kind: PageTimingKind, ms: number) {
  const body = JSON.stringify({ address: location.pathname + location.search, kind, ms: Math.round(ms) });
  if (!navigator.sendBeacon?.('/api/speed', body)) {
    void fetch('/api/speed', { method: 'POST', body, keepalive: true }).catch(() => undefined);
  }
}

/**
 * Measures how long pages take to open and sends it to the host's speed screen:
 * a fresh load until the page has fully loaded, a link inside the app from the click until
 * the new page is on the screen. Renders nothing.
 */
export function SpeedReporter() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const clickedAt = useRef<number | null>(null);
  const first = useRef(true);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const link = (event.target as Element | null)?.closest?.('a');
      if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
      const url = new URL(link.href, location.href);
      if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
      if (url.pathname === location.pathname && url.search === location.search) return;
      clickedAt.current = performance.now();
    }
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      const report = () => {
        const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
        if (entry && entry.loadEventEnd > 0) send('load', entry.loadEventEnd);
      };
      if (document.readyState === 'complete') setTimeout(report, 0);
      else window.addEventListener('load', () => setTimeout(report, 0), { once: true });
      return;
    }
    const start = clickedAt.current;
    clickedAt.current = null;
    // Back/forward and redirects have no click to measure from.
    if (start === null || document.visibilityState === 'hidden') return;
    requestAnimationFrame(() => send('nav', performance.now() - start));
  }, [pathname, search]);

  return null;
}
