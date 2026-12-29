import { ListChecks, Plus } from 'lucide-react';
import Link from 'next/link';
import { getNow, getTranslations } from 'next-intl/server';
import { buttonClass, Card, EmptyState } from '@/components/ui';
import { findingCounts } from '@/features/search/findings';
import { searchRoom } from '@/features/search/guard';
import { listRequests } from '@/features/search/requests';
import { RequestTable } from '@/features/search/RequestTable';
import { canManageStaff } from '@/features/settings/invites';
import { cn } from '@/lib/cn';

/** Shown until there is a request: what one may look like. The same ones are offered in the form. */
const EXAMPLES = ['candidate.drivers', 'other.home', 'other.sofa'] as const;

export async function generateMetadata() {
  await searchRoom();
  const t = await getTranslations('search');
  return { title: `${t('tabs.requests')} — ${t('title')}` };
}

export default async function SearchRequestsPage() {
  const { db, user } = await searchRoom();
  const clock = await getNow();
  const [t, tabs, requests, counts, canDelete] = await Promise.all([
    getTranslations('search.requests'),
    getTranslations('search.tabs'),
    listRequests(db),
    findingCounts(db, clock.getTime()),
    canManageStaff(db, user),
  ]);
  const live = requests.filter((request) => request.state !== 'archived');
  const archived = requests.filter((request) => request.state === 'archived');
  const archiveTitle = t('archive', { count: archived.length });

  return (
    <>
      <div className="mb-4 flex flex-col items-start gap-3 sm:flex-row sm:justify-between">
        <p className="text-muted max-w-prose text-sm">{t('intro')}</p>
        {/* Until there is a request the button stands below, under the examples. */}
        {requests.length > 0 && (
          <Link href="/search/requests/new" className={cn(buttonClass(), 'shrink-0')}>
            <Plus className="size-4" aria-hidden />
            {t('new')}
          </Link>
        )}
      </div>

      <div className="flex flex-col gap-4">
        <Card>
          {live.length > 0 ? (
            <RequestTable label={tabs('requests')} requests={live} counts={counts} canDelete={canDelete} />
          ) : archived.length > 0 ? (
            <EmptyState
              icon={<ListChecks className="size-8" aria-hidden />}
              title={t('onlyArchived.title')}
              description={t('onlyArchived.text')}
            />
          ) : (
            <EmptyState
              icon={<ListChecks className="size-8" aria-hidden />}
              title={t('empty.title')}
              description={t('empty.text')}
              action={
                <div className="flex flex-col items-center gap-4">
                  <ul className="text-muted flex max-w-md list-disc flex-col gap-1 pl-5 text-left text-sm">
                    {EXAMPLES.map((example) => (
                      <li key={example}>{t(`examples.${example}`)}</li>
                    ))}
                  </ul>
                  <Link href="/search/requests/new" className={buttonClass()}>
                    {t('create')}
                  </Link>
                </div>
              }
            />
          )}
        </Card>

        {archived.length > 0 && (
          <Card>
            <details open={live.length === 0}>
              <summary className="text-muted hover:text-fg cursor-pointer py-1 text-sm">{archiveTitle}</summary>
              <div className="mt-3">
                <RequestTable label={archiveTitle} requests={archived} counts={counts} canDelete={canDelete} />
              </div>
            </details>
          </Card>
        )}
      </div>
    </>
  );
}
