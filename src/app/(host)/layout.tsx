import { LogOut } from 'lucide-react';
import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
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
      <header className="bg-bg flex max-w-full min-w-0 flex-wrap items-center gap-3 border-b px-4 py-2">
        <p className="text-accent mr-auto font-semibold">{t('common.appName')}</p>
        <ThemeSwitcher initial={theme} />
        <LocaleSwitcher />
        <span className="ml-2 text-sm font-medium">{host.name}</span>
        <form action={logout}>
          <button
            type="submit"
            className="text-muted hover:text-fg hover:bg-surface-hover flex items-center gap-1.5 rounded-md px-2 py-1 text-sm"
          >
            <LogOut className="size-4" aria-hidden />
            {t('nav.signOut')}
          </button>
        </form>
      </header>
      <main className="mx-auto w-full max-w-4xl flex-1 p-4 md:p-6">{children}</main>
    </div>
  );
}
