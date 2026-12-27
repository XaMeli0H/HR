import { Suspense, type ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { AppVersion } from '@/components/shell/AppVersion';
import { SpeedReporter } from '@/components/shell/SpeedReporter';
import { countOverdue } from '@/features/deadlines/reminders';
import { NavProgress } from '@/components/shell/NavProgress';
import { PageTransition } from '@/components/shell/PageTransition';
import { MenuShell } from '@/components/shell/MenuShell';
import { MobileNav } from '@/components/shell/MobileNav';
import { SIDE_MENU_ID } from '@/components/shell/nav';
import { RoomProvider } from '@/components/shell/RoomContext';
import { Sidebar } from '@/components/shell/Sidebar';
import { Topbar, UserControls } from '@/components/shell/Topbar';
import { cn } from '@/lib/cn';
import { currentRoom } from '@/lib/room';
import { today } from '@/lib/dates';
import { getPreferences } from '@/lib/preferences-server';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const { user, room, db } = await currentRoom();
  const [t, overdueCount, { menuHidden }] = await Promise.all([
    getTranslations('common'),
    countOverdue(db, today()),
    getPreferences(),
  ]);
  return (
    <MenuShell initialHidden={menuHidden} className="flex min-h-dvh w-full max-w-full min-w-0 flex-col md:flex-row">
      {/* Phone: a slim bar and the menu in a drawer. */}
      <MobileNav appName={t('appName')} roomName={room.name} overdueCount={overdueCount}>
        <UserControls user={user} stacked />
        <AppVersion className="px-2 pt-3" />
      </MobileNav>
      {/*
        A column as tall as the window: the menu scrolls if it does not fit, the version stays at the bottom.
        Hidden by the person, it slides out to the left and leaves the tab order.
      */}
      <aside
        id={SIDE_MENU_ID}
        className={cn(
          'bg-surface hidden p-3 md:sticky md:top-0 md:flex md:h-dvh md:w-56 md:shrink-0 md:flex-col md:border-r',
          'md:transition-[margin-left,visibility] md:duration-200 md:ease-out',
          'md:group-data-[menu=hidden]/shell:invisible md:group-data-[menu=hidden]/shell:-ml-56',
          // While hidden, the width moves together with the margin: both follow the scale, and the
          // menu stays out of sight. A menu that is shown takes a new scale at once, as the page does.
          'md:group-data-[menu=hidden]/shell:transition-[margin-left,width,visibility]',
        )}
      >
        <p className="text-accent px-2.5 font-semibold">{t('appName')}</p>
        {/* Which room this is: every page below shows only its data. */}
        <p className="text-muted mb-3 shrink-0 truncate px-2.5 text-xs" title={room.name}>
          {room.name}
        </p>
        <Sidebar overdueCount={overdueCount} />
        <AppVersion className="mt-auto px-2.5 pt-3" />
      </aside>
      <Suspense fallback={null}>
        <SpeedReporter />
        <NavProgress />
      </Suspense>
      <div className="flex w-full max-w-full min-w-0 flex-1 flex-col">
        <Topbar user={user} roomName={room.name} overdueCount={overdueCount} />
        {/* The page takes the width the hidden menu gave up (72rem + 14rem): more room on a wide screen too. */}
        <main
          className={cn(
            'mx-auto w-full max-w-6xl flex-1 p-3 sm:p-4 md:p-6',
            'md:transition-[max-width] md:duration-200 md:ease-out md:group-data-[menu=hidden]/shell:max-w-[86rem]',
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
