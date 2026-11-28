import { DoorOpen, LogOut } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { logout } from '@/features/auth/actions';
import { leaveRoomAction } from '@/features/rooms/actions';
import type { SessionUser } from '@/lib/auth';
import { getPreferences } from '@/lib/preferences-server';
import { LocaleSwitcher } from './LocaleSwitcher';
import { ScaleSwitcher } from './ScaleSwitcher';
import { ThemeSwitcher } from './ThemeSwitcher';

export async function Topbar({ user }: { user: SessionUser }) {
  const t = await getTranslations('nav');
  const { theme, scale } = await getPreferences();
  return (
    <header className="bg-bg flex max-w-full min-w-0 flex-wrap items-center justify-end gap-3 border-b px-4 py-2">
      <ThemeSwitcher initial={theme} />
      <ScaleSwitcher initial={scale} />
      <LocaleSwitcher />
      {user.isHost && (
        // Only a host can be in more than one room.
        <form action={leaveRoomAction} className="mr-auto">
          <button
            type="submit"
            className="text-muted hover:text-fg hover:bg-surface-hover flex items-center gap-1.5 rounded-md px-2 py-1 text-sm"
          >
            <DoorOpen className="size-4" aria-hidden />
            {t('rooms')}
          </button>
        </form>
      )}
      <span className="ml-2 text-sm font-medium">{user.name}</span>
      <form action={logout}>
        <button
          type="submit"
          className="text-muted hover:text-fg hover:bg-surface-hover flex items-center gap-1.5 rounded-md px-2 py-1 text-sm"
        >
          <LogOut className="size-4" aria-hidden />
          {t('signOut')}
        </button>
      </form>
    </header>
  );
}
