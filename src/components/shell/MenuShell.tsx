'use client';

import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { MENU_COOKIE, menuValue, savePreference } from '@/lib/preferences';

const MenuContext = createContext<{ collapsed: boolean; toggle: () => void }>({ collapsed: false, toggle: () => {} });

/** Whether the left menu is collapsed to a strip of icons. */
export function useMenuCollapsed(): boolean {
  return useContext(MenuContext).collapsed;
}

type MenuShellProps = {
  initialCollapsed: boolean;
  className?: string;
  children: ReactNode;
};

/**
 * The frame of a room's pages: holds whether the left menu is collapsed (from `md` up) and says so
 * in `data-menu`, which everything around the menu follows in CSS. The choice is remembered on this
 * device and comes back from the server as `initialCollapsed`, so the page is drawn right the first time.
 */
export function MenuShell({ initialCollapsed, className, children }: MenuShellProps) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    savePreference(MENU_COOKIE, menuValue(next));
  }
  return (
    <MenuContext.Provider value={{ collapsed, toggle }}>
      <div data-menu={collapsed ? 'collapsed' : 'expanded'} className={cn('group/shell', className)}>
        {children}
      </div>
    </MenuContext.Provider>
  );
}

/** The button at the top of the left menu: collapses it and expands it back. A square like the icons under it. */
export function MenuToggle() {
  const t = useTranslations('nav');
  const { collapsed, toggle } = useContext(MenuContext);
  const Icon = collapsed ? PanelLeftOpen : PanelLeftClose;
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={t('menu')}
      aria-expanded={!collapsed}
      title={t(collapsed ? 'expandMenu' : 'collapseMenu')}
      className={cn(
        'text-muted hover:text-fg hover:bg-surface-hover flex size-9 shrink-0 items-center justify-center rounded-md',
        'transition-[background-color,color,scale] duration-150 active:scale-95',
      )}
    >
      <Icon className="size-5" aria-hidden />
    </button>
  );
}
