import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { LocaleSwitcher } from '@/components/shell/LocaleSwitcher';
import { RoomBadge } from '@/components/shell/RoomBadge';
import { ThemeSwitcher } from '@/components/shell/ThemeSwitcher';
import { getPreferences } from '@/lib/preferences-server';

export default async function AuthLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations('common');
  const { theme } = await getPreferences();
  return (
    <div className="bg-surface flex min-h-dvh flex-col">
      <div className="flex justify-end gap-2 p-4">
        <ThemeSwitcher initial={theme} />
        <LocaleSwitcher />
      </div>
      <main className="flex flex-1 items-start justify-center px-4 pt-[10vh]">
        <div className="w-full max-w-sm">
          <p className="text-accent mb-6 flex flex-wrap items-center justify-center gap-2 text-lg font-semibold">
            {t('appName')}
            <RoomBadge />
          </p>
          {children}
        </div>
      </main>
    </div>
  );
}
