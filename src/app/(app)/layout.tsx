import { Suspense, type ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { SpeedReporter } from '@/components/shell/SpeedReporter';
import { countOverdue } from '@/features/deadlines/reminders';
import { NavProgress } from '@/components/shell/NavProgress';
import { PageTransition } from '@/components/shell/PageTransition';
import { MobileNav } from '@/components/shell/MobileNav';
import { RoomProvider } from '@/components/shell/RoomContext';
import { Sidebar } from '@/components/shell/Sidebar';
import { Topbar, UserControls } from '@/components/shell/Topbar';
import { currentRoom } from '@/lib/room';
import { today } from '@/lib/dates';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const { user, room, db } = await currentRoom();
  const [t, overdueCount] = await Promise.all([getTranslations('common'), countOverdue(db, today())]);
  return (
    <div className="flex min-h-dvh w-full max-w-full min-w-0 flex-col md:flex-row">
      {/* Phone: a slim bar and the menu in a drawer. */}
      <MobileNav appName={t('appName')} roomName={room.name} overdueCount={overdueCount}>
        <UserControls user={user} stacked />
      </MobileNav>
      <aside className="bg-surface hidden p-3 md:sticky md:top-0 md:block md:h-dvh md:w-56 md:shrink-0 md:border-r">
        <p className="text-accent px-2.5 font-semibold">{t('appName')}</p>
        {/* Which room this is: every page below shows only its data. */}
        <p className="text-muted mb-3 truncate px-2.5 text-xs" title={room.name}>
          {room.name}
        </p>
        <Sidebar overdueCount={overdueCount} />
      </aside>
      <Suspense fallback={null}>
        <SpeedReporter />
        <NavProgress />
      </Suspense>
      <div className="flex w-full max-w-full min-w-0 flex-1 flex-col">
        <Topbar user={user} />
        <main className="mx-auto w-full max-w-6xl flex-1 p-3 sm:p-4 md:p-6">
          <RoomProvider roomId={room.id}>
            <PageTransition>{children}</PageTransition>
          </RoomProvider>
        </main>
      </div>
    </div>
  );
}
