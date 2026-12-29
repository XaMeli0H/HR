import { SearchX } from 'lucide-react';
import Link from 'next/link';
import { getNow, getTranslations } from 'next-intl/server';
import { Button, buttonClass, Card, EmptyState, Field, Input, Select } from '@/components/ui';
import { hasAdverts, listRejected } from '@/features/search/findings';
import { FreshList } from '@/features/search/FreshList';
import { searchRoom } from '@/features/search/guard';
import { ListFoot } from '@/features/search/ListFoot';
import { RejectedCard } from '@/features/search/RejectedCard';
import { parseRejectedQuery, promoteChoices, REJECTED_QUERY_MAX, rejectedHref } from '@/features/search/rejectedView';
import { listRequests } from '@/features/search/requests';
import { canManageStaff } from '@/features/settings/invites';

export async function generateMetadata() {
  await searchRoom();
  const t = await getTranslations('search');
  return { title: `${t('tabs.rejected')} — ${t('title')}` };
}

export default async function SearchRejectedPage({ searchParams }: PageProps<'/search/rejected'>) {
  const { db, user } = await searchRoom();
  const [params, clock] = await Promise.all([searchParams, getNow()]);
  const now = clock.getTime();
  // Only the list waits for the requests (an unknown one is no filter); everything else is read meanwhile.
  const requestsRead = listRequests(db);
  const listing = requestsRead.then(async (requests) => {
    const query = parseRejectedQuery(params, requests.map((r) => r.id));
    return { query, list: await listRejected(db, query, query.after ?? null, now) };
  });
  const [t, requests, { query, list }, adverts, canDelete] = await Promise.all([
    getTranslations('search'),
    requestsRead,
    listing,
    hasAdverts(db),
    canManageStaff(db, user),
  ]);
  const filtered = query.query !== undefined || query.requestId !== undefined;
  // The start of the list under the filter as it is.
  const start = { query: query.query, requestId: query.requestId };
  const count = t(filtered ? 'rejected.found' : 'rejected.total', { count: list.total });
  const { options, initial } = promoteChoices(requests, query.requestId);
  const reset = (
    <Link href="/search/rejected" className={buttonClass('ghost')}>
      {t('rejected.reset')}
    </Link>
  );

  return (
    <>
      <FreshList stamp={now} />
      <p className="text-muted mb-4 max-w-prose text-sm">{t('rejected.intro')}</p>

      {(adverts || filtered) && (
        // Keyed by the address: the fields are uncontrolled and have to follow a link such as «Reset».
        <form
          key={rejectedHref(start)}
          method="get"
          action="/search/rejected"
          className="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start"
        >
          <Field label={t('rejected.words')} htmlFor="sr-q" className="sm:w-64">
            <Input id="sr-q" type="search" name="q" maxLength={REJECTED_QUERY_MAX} defaultValue={query.query} />
          </Field>
          {requests.length > 0 && (
            <Field label={t('rejected.request')} htmlFor="sr-request" className="sm:w-64" hint={t('rejected.requestHint')}>
              <Select id="sr-request" name="request" defaultValue={query.requestId ?? ''}>
                <option value="">{t('rejected.allRequests')}</option>
                {requests.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.state === 'active'
                      ? r.title
                      : t(r.state === 'paused' ? 'item.pausedOption' : 'item.archivedOption', { title: r.title })}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {/* Level with the fields: the padding is the height of their labels. */}
          <div className="flex flex-wrap gap-2 sm:pt-6.5">
            <Button type="submit" variant="secondary">
              {t('rejected.find')}
            </Button>
            {filtered && reset}
          </div>
        </form>
      )}

      {list.total === 0 ? (
        <Card>
          <EmptyState
            icon={<SearchX className="size-8" aria-hidden />}
            title={t(filtered ? 'rejected.nothing.title' : 'rejected.empty.title')}
            description={t(filtered ? 'rejected.nothing.text' : 'rejected.empty.text')}
            action={
              filtered ? (
                reset
              ) : adverts ? undefined : (
                <Link href="/search/sources" className={buttonClass()}>
                  {t('rejected.empty.action')}
                </Link>
              )
            }
          />
        </Card>
      ) : (
        <div className="max-w-3xl">
          <p className="mb-3 text-sm font-medium">{count}</p>
          {/* Keyed by the address: what was taken or chosen on one list must not stay on another. */}
          <ul key={rejectedHref(query)} className="flex flex-col gap-3">
            {list.rows.map((rejected) => (
              <li key={rejected.itemId}>
                <RejectedCard rejected={rejected} options={options} initial={initial} canDelete={canDelete} />
              </li>
            ))}
          </ul>
          <ListFoot
            list={list}
            href={(after) => rejectedHref({ ...start, after })}
            note={list.next === null ? t('rejected.end') : count}
          />
        </div>
      )}
    </>
  );
}
