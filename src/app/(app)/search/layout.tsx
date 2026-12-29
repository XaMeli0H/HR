import { getNow, getTranslations } from 'next-intl/server';
import { after } from 'next/server';
import { PageHeader, Tabs } from '@/components/ui';
import { db } from '@/db';
import { cleanupIfDue } from '@/features/search/cleanup';
import { searchRoom } from '@/features/search/guard';
import { queueState } from '@/features/search/queue';
import { QueueBar } from '@/features/search/QueueBar';
import { TabsInView } from '@/features/search/TabsInView';

export default async function SearchLayout({ children }: LayoutProps<'/search'>) {
  const session = await searchRoom();
  const [t, now] = await Promise.all([getTranslations('search'), getNow()]);
  const queue = await queueState(session.db, now.getTime());
  // Sweeps out what is past its time in all rooms, after the page is sent; it decides itself whether it is due.
  after(() => cleanupIfDue(db, now.getTime()));

  return (
    <>
      <PageHeader title={t('title')} />
      <TabsInView>
        <Tabs
          items={[
            { href: '/search', label: t('tabs.findings') },
            { href: '/search/rejected', label: t('tabs.rejected') },
            { href: '/search/requests', label: t('tabs.requests'), nested: true },
            { href: '/search/sources', label: t('tabs.sources') },
            { href: '/search/stats', label: t('tabs.stats') },
          ]}
        />
      </TabsInView>
      {/* What the bar remembers is of one room: in another one it starts anew. */}
      <QueueBar key={session.room.id} queue={queue} isHost={session.user.isHost} />
      {children}
    </>
  );
}
