import { Suspense, type ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { AppVersion } from '@/components/shell/AppVersion';
import { SpeedReporter } from '@/components/shell/SpeedReporter';
import { countOverdue } from '@/features/deadlines/reminders';
import { NavProgress } from '@/components/shell/NavProgress';
import { PageTransition } from '@/components/shell/PageTransition';
import { MenuShell, MenuToggle } from '@/components/shell/MenuShell';
import { MobileNav } from '@/components/shell/MobileNav';
import { RoomProvider } from '@/components/shell/RoomContext';
import { Sidebar } from '@/components/shell/Sidebar';
import { Topbar, UserControls } from '@/components/shell/Topbar';
import { cn } from '@/lib/cn';
import { currentRoom } from '@/lib/room';
import { today } from '@/lib/dates';
import { getPreferences } from '@/lib/preferences-server';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const { user, room, db } = await currentRoom();
  const [t, overdueCount, { menuCollapsed }] = await Promise.all([
    getTranslations('common'),
    countOverdue(db, today()),
    getPreferences(),
  ]);
  return (
    <MenuShell initialCollapsed={menuCollapsed} className="flex min-h-dvh w-full max-w-full min-w-0 flex-col md:flex-row">
      {/* Phone: a slim bar and the menu in a drawer. */}
      <MobileNav appName={t('appName')} roomName={room.name} overdueCount={overdueCount}>
        <UserControls user={user} stacked />
        <AppVersion className="px-2 pt-3" />
      </MobileNav>
      {/*
        A column as tall as the window: the menu scrolls if it does not fit, the version stays at the bottom.
        Collapsed by the person, it is a strip as wide as one square with an icon, its padding and the border;
        above the page, so that the names shown beside the icons are too.
      */}
      <aside
        className={cn(
          'bg-surface hidden p-3 md:sticky md:top-0 md:flex md:h-dvh md:w-56 md:shrink-0 md:flex-col md:border-r',
          'md:transition-[width] md:duration-200 md:ease-out',
          'md:group-data-[menu=collapsed]/shell:z-30 md:group-data-[menu=collapsed]/shell:w-[calc(3.75rem+1px)]',
        )}
      >
        <div className="mb-3 flex items-start">
          <div
            className={cn(
              'min-w-0 flex-1 overflow-hidden transition-[opacity,visibility] duration-150',
              'group-data-[menu=collapsed]/shell:invisible group-data-[menu=collapsed]/shell:opacity-0',
            )}
          >
            <p className="text-accent truncate px-2.5 font-semibold">{t('appName')}</p>
            {/* Which room this is: every page below shows only its data. */}
            <p className="text-muted truncate px-2.5 text-xs" title={room.name}>
              {room.name}
            </p>
          </div>
          <MenuToggle />
        </div>
        <Sidebar overdueCount={overdueCount} />
        <AppVersion className="mt-auto px-2.5 pt-3 group-data-[menu=collapsed]/shell:hidden" />
        <AppVersion short className="-mx-3 mt-auto hidden pt-3 text-center group-data-[menu=collapsed]/shell:block" />
      </aside>
      <Suspense fallback={null}>
        <SpeedReporter />
        <NavProgress />
      </Suspense>
      <div className="flex w-full max-w-full min-w-0 flex-1 flex-col">
        <Topbar user={user} roomName={room.name} />
        {/* The page takes the width the collapsed menu gave up (72 + 14 - 3.75rem): more room on a wide screen too. */}
        <main
          className={cn(
            'mx-auto w-full max-w-6xl flex-1 p-3 sm:p-4 md:p-6',
            'md:transition-[max-width] md:duration-200 md:ease-out md:group-data-[menu=collapsed]/shell:max-w-[82.25rem]',
          )}
        >
          <RoomProvider roomId={room.id}>
            <PageTransition>{children}</PageTransition>
          </RoomProvider>
        </main>
      </div>
    </MenuShell>
  );
}
