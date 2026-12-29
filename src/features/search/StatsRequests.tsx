import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Badge, buttonClass, Card, EmptyState, Table, Td, Th } from '@/components/ui';
import { formatUsd } from './money';
import type { RequestStats } from './stats';
import { sortRequests } from './statsView';

/** What each request brought and what it cost, over its whole life. */
export function StatsRequests({ requests }: { requests: RequestStats[] }) {
  const t = useTranslations('search.stats.requests');
  const stats = useTranslations('search.stats');
  const tabs = useTranslations('search.tabs');
  const words = useTranslations('search.words');
  const locale = useLocale();
  const number = new Intl.NumberFormat(locale);
  const labels = {
    reviewed: t('reviewed'),
    fits: words('verdicts.fits'),
    maybe: words('verdicts.maybe'),
    no: words('verdicts.no'),
    good: words('ratings.good'),
    bad: words('ratings.bad'),
    cost: t('cost'),
  };

  return (
    <Card title={tabs('requests')}>
      {requests.length === 0 ? (
        <EmptyState
          title={t('empty')}
          action={
            <Link href="/search/requests/new" className={buttonClass('secondary')}>
              {t('create')}
            </Link>
          }
        />
      ) : (
        <>
          <p className="text-muted mb-3 max-w-prose text-sm">{stats('allTime')}</p>
          <Table label={tabs('requests')}>
            <thead>
              <tr>
                <Th>{t('request')}</Th>
                {Object.entries(labels).map(([column, label]) => (
                  <Th key={column}>{label}</Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sortRequests(requests).map((request) => (
                <tr key={request.id} className="hover:bg-surface-hover">
                  <Td className="font-medium wrap-anywhere sm:min-w-40">
                    <Link href={`/search/requests/${request.id}`} className="text-accent mr-2 hover:underline">
                      {request.title}
                    </Link>
                    {request.state !== 'active' && <Badge>{words(`requestStates.${request.state}`)}</Badge>}
                  </Td>
                  {(['reviewed', 'fits', 'maybe', 'no'] as const).map((column) => (
                    <Td key={column} label={labels[column]} className="tabular-nums">
                      {number.format(request[column])}
                    </Td>
                  ))}
                  <Td label={labels.good} className="tabular-nums">
                    {number.format(request.good)}
                    {request.rescued > 0 && (
                      <span className="text-muted block text-xs sm:whitespace-nowrap">
                        {t('rescued', { count: request.rescued })}
                      </span>
                    )}
                  </Td>
                  <Td label={labels.bad} className="tabular-nums">
                    {number.format(request.bad)}
                  </Td>
                  <Td label={labels.cost} className="tabular-nums">
                    {formatUsd(request.costMicroUsd, locale)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <p className="text-muted mt-3 max-w-prose text-sm">{t('note')}</p>
        </>
      )}
    </Card>
  );
}
