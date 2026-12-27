'use client';

import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { MENU_COOKIE, menuValue, savePreference } from '@/lib/preferences';
import { SIDE_MENU_ID } from './nav';
import { OverdueLink } from './OverdueLink';

const MenuContext = createContext<{ hidden: boolean; toggle: () => void }>({ hidden: false, toggle: () => {} });

type MenuShellProps = {
  initialHidden: boolean;
  className?: string;
  children: ReactNode;
};

/**
 * The frame of a room's pages: holds whether the left menu is hidden (from `md` up) and says so
 * in `data-menu`, which the menu and the page follow in CSS. The choice is remembered on this
 * device and comes back from the server as `initialHidden`, so the page is drawn right the first time.
 */
export function MenuShell({ initialHidden, className, children }: MenuShellProps) {
  const [hidden, setHidden] = useState(initialHidden);
  function toggle() {
    const next = !hidden;
    setHidden(next);
    savePreference(MENU_COOKIE, menuValue(next));
  }
  return (
    <MenuContext.Provider value={{ hidden, toggle }}>
      <div data-menu={hidden ? 'hidden' : 'shown'} className={cn('group/shell', className)}>
        {children}
      </div>
    </MenuContext.Provider>
  );
}

type MenuToggleProps = {
  roomName: string;
  overdueCount: number;
};

/**
 * The button that hides the left menu and brings it back. While the menu is hidden it also says
 * which room this is and how many deadlines are overdue: both are otherwise read in the menu.
 */
export function MenuToggle({ roomName, overdueCount }: MenuToggleProps) {
  const t = useTranslations('nav');
  const { hidden, toggle } = useContext(MenuContext);
  const Icon = hidden ? PanelLeftOpen : PanelLeftClose;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <button
        type="button"
        onClick={toggle}
        aria-label={t('menu')}
        aria-expanded={!hidden}
        aria-controls={SIDE_MENU_ID}
        title={t(hidden ? 'showMenu' : 'hideMenu')}
        className={cn(
          'text-muted hover:text-fg hover:bg-surface-hover -ml-1.5 rounded-md p-1.5',
          'transition-[background-color,color,scale] duration-150 active:scale-95',
        )}
      >
        <Icon className="size-5" aria-hidden />
      </button>
      {hidden && (
        <>
          <span className="text-muted max-w-48 truncate text-xs" title={roomName}>
            {roomName}
          </span>
          <OverdueLink count={overdueCount} className="px-1.5 py-1" />
        </>
      )}
    </div>
  );
}
