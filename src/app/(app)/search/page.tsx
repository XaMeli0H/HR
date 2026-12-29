import { ClipboardPaste, ListChecks, SearchX } from 'lucide-react';
import Link from 'next/link';
import { getNow, getTranslations } from 'next-intl/server';
import { buttonClass, Card, EmptyState, Pagination } from '@/components/ui';
import { FindingCard } from '@/features/search/FindingCard';
import { FreshFindings } from '@/features/search/FindingButtons';
import { findingCounts, hasAdverts, listFindings, listNewFindings, type NewFindings } from '@/features/search/findings';
import { FindingsFilterBar } from '@/features/search/FindingsFilterBar';
import {
  FINDINGS_SHOWS,
  findingsEmpty,
  findingsHref,
  parseFindingsQuery,
  sumFindingCounts,
  type FindingsEmpty,
  type FindingsQuery,
} from '@/features/search/findingsView';
import { searchRoom } from '@/features/search/guard';
import { queueState } from '@/features/search/queue';
import { listRequests } from '@/features/search/requests';
import { canManageStaff } from '@/features/settings/invites';
import { cn } from '@/lib/cn';

export async function generateMetadata() {
  await searchRoom();
  const t = await getTranslations('search');
  return { title: t('title') };
}

export default async function SearchPage({ searchParams }: PageProps<'/search'>) {
  const { db, user } = await searchRoom();
  const [params, clock] = await Promise.all([searchParams, getNow()]);
  const now = clock.getTime();
  // Only the list waits for the requests (an unknown one is no filter); everything else is read meanwhile.
  const requestsRead = listRequests(db);
  const listing = requestsRead.then(async (requests) => {
    const query = parseFindingsQuery(params, requests.map((r) => r.id));
    const { show, page, after = null } = query;
    const list =
      show === 'new' ? await listNewFindings(db, query, after, now) : await listFindings(db, { ...query, show }, page, now);
    return { query, list };
  });
  const [t, requests, { query, list }, counts, queue, adverts, canDelete] = await Promise.all([
    getTranslations('search'),
    requestsRead,
    listing,
    findingCounts(db, now),
    queueState(db, now),
    hasAdverts(db),
    canManageStaff(db, user),
  ]);
  const { requestId, verdict } = query;
  const address = findingsHref(query);
  // The start of a list under the filter as it is.
  const start = { show: query.show, requestId, verdict, page: 1 };
  // The counts know nothing of the verdict filter, so none are shown with it.
  const sums = verdict ? null : sumFindingCounts(counts, requestId);
  const empty = list.total
    ? null
    : findingsEmpty({
        query,
        requests: requests.length,
        activeRequests: queue.activeRequests,
        hasAdverts: adverts,
        pending: queue.waitingItems + queue.waitingMatches + queue.taken,
        unfiltered: sumFindingCounts(counts),
      });

  return (
    <>
      <FreshFindings key={address} />
      <div className="mb-4 flex flex-col items-start gap-3 sm:flex-row sm:justify-between">
        <p className="text-muted max-w-prose text-sm">{t('findings.intro')}</p>
        {/* Without a request the first step is to create one: that button is the main one then. */}
        <Link href="/search/sources" className={cn(buttonClass(requests.length ? 'primary' : 'secondary'), 'shrink-0')}>
          <ClipboardPaste className="size-4" aria-hidden />
          {t('findings.paste')}
        </Link>
      </div>

      <nav aria-label={t('findings.showLabel')} className="bg-surface mb-4 flex w-fit max-w-full flex-wrap rounded-lg border p-0.5 text-sm">
        {FINDINGS_SHOWS.map((show) => (
          <Link
            key={show}
            href={findingsHref({ ...start, show })}
            aria-current={query.show === show ? 'page' : undefined}
            className={cn(
              'rounded-md px-3 py-2 whitespace-nowrap sm:py-1.5',
              query.show === show ? 'bg-bg font-medium shadow-sm' : 'text-muted hover:text-fg',
            )}
          >
            {t(`findings.show.${show}`)}
            {sums && <span className="text-muted ml-1.5 tabular-nums">{sums[show]}</span>}
          </Link>
        ))}
      </nav>

      {requests.length > 0 && (
        <FindingsFilterBar
          query={query}
          requests={requests.map((r) => ({
            id: r.id,
            name: r.state === 'active' ? r.title : t('findings.requestOption', { title: r.title, state: t(`words.requestStates.${r.state}`) }),
          }))}
        />
      )}

      {empty ? (
        <Card>
          <Empty kind={empty} showAllHref={findingsHref({ show: query.show, page: 1 })} />
        </Card>
      ) : (
        <div className="max-w-3xl">
          {/* Keyed by the address: a card folded on one list must not stay folded on another. */}
          <ul key={address} className="flex flex-col gap-3">
            {list.rows.map((finding) => (
              <li key={finding.id}>
                <FindingCard finding={finding} query={query} canDelete={canDelete} />
              </li>
            ))}
          </ul>
          {'next' in list ? (
            <NewFoot list={list} start={start} />
          ) : (
            <Pagination
              page={list.page}
              pageCount={list.pageCount}
              total={list.total}
              pathname="/search"
              params={{ show: query.show, request: requestId, verdict }}
            />
          )}
        </div>
      )}
    </>
  );
}

/** Below the new ones: on to the next, and at the end how many were passed by without a mark. */
async function NewFoot({ list: { total, next, fromStart }, start }: { list: NewFindings; start: FindingsQuery }) {
  if (next === null && fromStart) return null;
  const t = await getTranslations('search.findings');
  return (
    <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-sm">
      {next !== null && (
        <Link href={findingsHref({ ...start, after: next })} className={buttonClass('secondary')}>
          {t('next')}
        </Link>
      )}
      <p className="text-muted">{t(next === null ? 'end' : 'total', { count: total })}</p>
      {!fromStart && (
        <Link href={findingsHref(start)} className={buttonClass('ghost')}>
          {t('toStart')}
        </Link>
      )}
    </div>
  );
}

async function Empty({ kind, showAllHref }: { kind: FindingsEmpty; showAllHref: string }) {
  const t = await getTranslations('search.findings.empty');
  const step = (href: string, label: string, variant: 'primary' | 'secondary' = 'secondary') => (
    <Link href={href} className={buttonClass(variant)}>
      {label}
    </Link>
  );
  const icon = <SearchX className="size-8" aria-hidden />;

  switch (kind) {
    case 'noRequests':
      return (
        <EmptyState
          icon={<ListChecks className="size-8" aria-hidden />}
          title={t('noRequests.title')}
          action={
            <div className="flex flex-col items-center gap-4">
              <ol className="text-muted max-w-md list-decimal pl-5 text-left text-sm">
                <li>{t('noRequests.step1')}</li>
                <li>{t('noRequests.step2')}</li>
                <li>{t('noRequests.step3')}</li>
              </ol>
              {step('/search/requests/new', t('noRequests.action'), 'primary')}
            </div>
          }
        />
      );
    case 'noAdverts':
      return (
        <EmptyState
          icon={icon}
          title={t('noAdverts.title')}
          description={t('noAdverts.text')}
          action={step('/search/sources', t('noAdverts.action'))}
        />
      );
    case 'filtered':
      return <EmptyState icon={icon} title={t('filtered.title')} action={step(showAllHref, t('filtered.action'))} />;
    case 'analyzing':
      return <EmptyState icon={icon} title={t('analyzing.title')} description={t('analyzing.text')} />;
    case 'paused':
      return (
        <EmptyState
          icon={icon}
          title={t('paused.title')}
          description={t('paused.text')}
          action={step('/search/requests', t('paused.action'))}
        />
      );
    case 'noNew':
      return (
        <EmptyState
          icon={icon}
          title={t('noNew.title')}
          description={t('noNew.text')}
          action={step('/search/rejected', t('noNew.action'))}
        />
      );
    default:
      return <EmptyState icon={icon} title={t(kind)} />;
  }
}
