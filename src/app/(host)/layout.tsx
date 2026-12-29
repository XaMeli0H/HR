import { LogOut } from 'lucide-react';
import { Suspense, type ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { AppVersion } from '@/components/shell/AppVersion';
import { SpeedReporter } from '@/components/shell/SpeedReporter';
import { LocaleSwitcher } from '@/components/shell/LocaleSwitcher';
import { ThemeSwitcher } from '@/components/shell/ThemeSwitcher';
import { logout } from '@/features/auth/actions';
import { getPreferences } from '@/lib/preferences-server';
import { requireHost } from '@/lib/room';

/** The host's own pages, above the rooms: no room menu, only the rooms themselves. */
export default async function HostLayout({ children }: { children: ReactNode }) {
  const host = await requireHost();
  const [t, { theme }] = await Promise.all([getTranslations(), getPreferences()]);
  return (
    <div className="bg-surface flex min-h-dvh flex-col">
      <header className="bg-bg flex max-w-full min-w-0 flex-wrap items-center gap-1.5 border-b px-3 py-2 sm:gap-3 sm:px-4">
        <p className="text-accent mr-auto font-semibold">{t('common.appName')}</p>
        <ThemeSwitcher initial={theme} />
        <LocaleSwitcher />
        {/* On a phone the bar keeps one row: no name, the sign-out button shows only its icon. */}
        <span className="ml-2 hidden text-sm font-medium sm:inline">{host.name}</span>
        <form action={logout}>
          <button
            type="submit"
            className="text-muted hover:text-fg hover:bg-surface-hover flex items-center gap-1.5 rounded-md p-2 text-sm sm:px-2 sm:py-1"
          >
            <LogOut className="size-4" aria-hidden />
            <span className="max-sm:sr-only">{t('nav.signOut')}</span>
          </button>
        </form>
      </header>
      <Suspense fallback={null}>
        <SpeedReporter />
      </Suspense>
      <main className="mx-auto w-full max-w-6xl flex-1 p-3 sm:p-4 md:p-6">{children}</main>
      <AppVersion className="p-4 text-center" />
    </div>
  );
}
