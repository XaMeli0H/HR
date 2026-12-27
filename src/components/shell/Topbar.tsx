import { DoorOpen, LogOut } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { logout } from '@/features/auth/actions';
import { leaveRoomAction } from '@/features/rooms/actions';
import type { SessionUser } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { getPreferences } from '@/lib/preferences-server';
import { LocaleSwitcher } from './LocaleSwitcher';
import { ScaleSwitcher } from './ScaleSwitcher';
import { ThemeSwitcher } from './ThemeSwitcher';

const linkButton =
  'text-muted hover:text-fg hover:bg-surface-hover flex items-center gap-1.5 rounded-md px-2 py-1 text-sm transition-colors';

/**
 * Theme, scale, language, the host's way back to the rooms, the user and sign out.
 * `stacked`: laid out as a column for the phone drawer instead of one row.
 */
export async function UserControls({ user, stacked = false }: { user: SessionUser; stacked?: boolean }) {
  const t = await getTranslations('nav');
  const { theme, scale } = await getPreferences();
  const switchers = (
    <>
      <ThemeSwitcher initial={theme} />
      <ScaleSwitcher initial={scale} />
      <LocaleSwitcher />
    </>
  );
  const rooms = user.isHost && (
    // Only a host can be in more than one room.
    <form action={leaveRoomAction} className={stacked ? undefined : 'mr-auto'}>
      <button type="submit" className={cn(linkButton, stacked && 'w-full py-2.5')}>
        <DoorOpen className="size-4" aria-hidden />
        {t('rooms')}
      </button>
    </form>
  );
  const signOut = (
    <form action={logout}>
      <button type="submit" className={cn(linkButton, stacked && 'w-full py-2.5')}>
        <LogOut className="size-4" aria-hidden />
        {t('signOut')}
      </button>
    </form>
  );

  if (stacked) {
    return (
      <div className="flex flex-col gap-2">
        <p className="truncate px-2 text-sm font-medium">{user.name}</p>
        {rooms}
        {signOut}
        <div className="flex flex-wrap items-center gap-2 px-2 pt-1">{switchers}</div>
      </div>
    );
  }
  return (
    <>
      {switchers}
      {rooms}
      <span className="ml-2 text-sm font-medium">{user.name}</span>
      {signOut}
    </>
  );
}

/** The top bar from `md` up; on a phone the same controls live in the menu drawer. */
export function Topbar({ user, roomName }: { user: SessionUser; roomName: string }) {
  return (
    <header className="bg-bg hidden max-w-full min-w-0 items-center gap-3 border-b px-4 py-2 md:flex">
      {/* Which room this is: the left menu says it, but has no space for it while collapsed. */}
      <p
        className="text-muted hidden max-w-48 truncate text-xs md:group-data-[menu=collapsed]/shell:block"
        title={roomName}
      >
        {roomName}
      </p>
      {/* The controls wrap among themselves; the name of the room keeps its place at the left edge. */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-3">
        <UserControls user={user} />
      </div>
    </header>
  );
}
