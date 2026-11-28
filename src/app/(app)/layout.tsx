import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db';
import { countOverdue } from '@/features/deadlines/reminders';
import { RoomBadge } from '@/components/shell/RoomBadge';
import { Sidebar } from '@/components/shell/Sidebar';
import { Topbar } from '@/components/shell/Topbar';
import { requireUser } from '@/lib/auth';
import { today } from '@/lib/dates';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const [t, overdueCount] = await Promise.all([getTranslations('common'), countOverdue(db, today())]);
  return (
    <div className="flex min-h-dvh w-full max-w-full min-w-0 flex-col md:flex-row">
      <aside className="bg-surface w-full max-w-full min-w-0 border-b p-3 md:sticky md:top-0 md:h-dvh md:w-56 md:shrink-0 md:border-r md:border-b-0">
        <p className="text-accent mb-3 flex flex-wrap items-center gap-2 px-2.5 font-semibold">
          {t('appName')}
          <RoomBadge />
        </p>
        <Sidebar overdueCount={overdueCount} />
      </aside>
      <div className="flex w-full max-w-full min-w-0 flex-1 flex-col">
        <Topbar user={user} />
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
