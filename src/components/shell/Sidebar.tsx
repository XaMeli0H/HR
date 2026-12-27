'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { cn } from '@/lib/cn';
import { useMenuCollapsed } from './MenuShell';
import { NAV_GROUPS, NAV_ITEMS, type NavItem } from './nav';

function isActive(pathname: string, href: string) {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

type SidebarProps = {
  /** Shown as a badge on the deadlines item; nothing when 0. */
  overdueCount?: number;
  /** In the phone drawer: all items in one plain column, never collapsed. */
  drawer?: boolean;
};

/**
 * The items of the menu. On the left of the page they are in groups; collapsed, a short line stands
 * for every heading and only the icons are left, in the very places they had. The name of an item is
 * then shown beside its icon, under the mouse or in keyboard focus.
 */
export function Sidebar({ overdueCount = 0, drawer = false }: SidebarProps) {
  const pathname = usePathname();
  const t = useTranslations('nav');
  const collapsed = useMenuCollapsed() && !drawer;
  const [hint, setHint] = useState<{ href: string; top: number } | null>(null);

  function showHint(href: string, link: HTMLElement) {
    const { top, height } = link.getBoundingClientRect();
    setHint({ href, top: top + height / 2 });
  }

  function item({ href, key, icon: Icon }: NavItem) {
    const active = isActive(pathname, href);
    return (
      <Link
        key={href}
        href={href}
        aria-current={active ? 'page' : undefined}
        onPointerEnter={(e) => e.pointerType !== 'touch' && showHint(href, e.currentTarget)}
        onPointerLeave={() => setHint(null)}
        onFocus={({ currentTarget: link }) => {
          // A frame later: by then the browser has scrolled the item into view.
          requestAnimationFrame(() => link.matches(':focus-visible') && showHint(href, link));
        }}
        onBlur={() => setHint(null)}
        onClick={() => setHint(null)}
        className={cn(
          'flex shrink-0 items-center gap-2.5 rounded-md px-2.5 text-sm whitespace-nowrap transition-colors duration-150',
          drawer ? 'py-2.5' : 'relative h-9 overflow-hidden',
          active ? 'bg-accent-soft text-accent font-medium' : 'text-fg hover:bg-surface-hover',
        )}
      >
        <Icon className="size-4 shrink-0" aria-hidden />
        <span className={cn('transition-opacity duration-150', collapsed && 'opacity-0')}>{t(key)}</span>
        {href === '/deadlines' && overdueCount > 0 && (
          <span
            className={cn(
              'bg-danger rounded-full font-medium text-white',
              collapsed ? 'absolute top-0 right-0 min-w-3.5 px-1 text-center text-[0.625rem]/3.5' : 'ml-auto px-1.5 text-xs',
            )}
          >
            <span aria-hidden>{overdueCount}</span>
            <span className="sr-only">{t('overdue', { count: overdueCount })}</span>
          </span>
        )}
        {collapsed && hint?.href === href && (
          // Fixed: the menu scrolls in a low window and would cut it off.
          <span aria-hidden style={{ top: hint.top }} className="fixed left-12 -translate-y-1/2 pl-4">
            <span className="bg-fg text-bg block rounded-md px-2 py-1 text-xs font-medium shadow-lg">{t(key)}</span>
          </span>
        )}
      </Link>
    );
  }

  if (drawer) {
    return (
      <nav aria-label={t('menu')} className="relative flex w-full max-w-full min-w-0 flex-col gap-0.5">
        {NAV_ITEMS.map(item)}
      </nav>
    );
  }
  return (
    <nav
      aria-label={t('menu')}
      onScroll={() => setHint(null)}
      className={cn(
        // The padding is room for the focus ring, which the scroll box would cut off.
        'relative -m-1 flex flex-col gap-0.5 overflow-x-hidden overflow-y-auto p-1',
        // A scroll bar that takes up width would leave none for the icons.
        collapsed && '[scrollbar-width:none]',
      )}
    >
      {NAV_GROUPS.map(({ heading, items }) => (
        <div
          key={heading}
          role={heading ? 'group' : undefined}
          aria-label={heading ? t(heading) : undefined}
          className="flex flex-col gap-0.5"
        >
          {heading && (
            <div aria-hidden className="text-muted relative flex h-7 items-end overflow-hidden px-2.5 pb-1 text-xs whitespace-nowrap">
              <span className={cn('transition-opacity duration-150', collapsed && 'opacity-0')}>{t(heading)}</span>
              <span
                className={cn(
                  'border-muted/50 absolute top-1/2 left-2 w-5 border-t transition-opacity duration-150',
                  !collapsed && 'opacity-0',
                )}
              />
            </div>
          )}
          {items.map(item)}
        </div>
      ))}
    </nav>
  );
}
