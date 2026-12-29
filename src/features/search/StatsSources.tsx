import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { buttonClass, Card, EmptyState, Table, Td, Th } from '@/components/ui';
import { webUrl } from './advert';
import { ITEM_TTL_DAYS } from './const';
import type { SourceStats } from './stats';

const COLUMNS = ['received', 'repeats', 'dropped', 'screenedOut', 'findings', 'expired'] as const;

/** Where the good adverts come from. Findings are a bare number: one advert can be several. */
export function StatsSources({ sources }: { sources: SourceStats[] }) {
  const t = useTranslations('search.stats.sources');
  const stats = useTranslations('search.stats');
  const tabs = useTranslations('search.tabs');
  const columns = useTranslations('search.sources.columns');
  const findings = useTranslations('search.findings');
  const words = useTranslations('search.words');
  const number = new Intl.NumberFormat(useLocale());
  const labels = {
    received: columns('received'),
    repeats: columns('repeats'),
    dropped: columns('dropped'),
    screenedOut: t('screenedOut'),
    findings: columns('findings'),
    expired: t('expired'),
  };

  return (
    <Card title={tabs('sources')}>
      {sources.length === 0 ? (
        <EmptyState
          title={t('empty')}
          action={
            <Link href="/search/sources" className={buttonClass('secondary')}>
              {findings('paste')}
            </Link>
          }
        />
      ) : (
        <>
          <p className="text-muted mb-3 max-w-prose text-sm">{stats('allTime')}</p>
          <Table label={tabs('sources')}>
            <thead>
              <tr>
                <Th>{columns('source')}</Th>
                {COLUMNS.map((column) => (
                  <Th key={column}>{labels[column]}</Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sources.map((source) => {
                const url = webUrl(source.url);
                return (
                  <tr key={source.id} className="hover:bg-surface-hover">
                    <Td className="font-medium wrap-anywhere sm:min-w-40">
                      {!source.title ? (
                        words(`sourceKinds.${source.kind}`)
                      ) : url ? (
                        <a href={url} className="text-accent hover:underline" target="_blank" rel="noopener noreferrer nofollow">
                          {source.title}
                        </a>
                      ) : (
                        source.title
                      )}
                    </Td>
                    {COLUMNS.map((column) => (
                      <Td key={column} label={labels[column]} className="tabular-nums">
                        {number.format(source[column])}
                      </Td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <div className="text-muted mt-3 flex max-w-prose flex-col gap-1 text-sm">
            <p>{t('note')}</p>
            <p>{t('noteDropped', { days: ITEM_TTL_DAYS })}</p>
            <p>{t('noteExpired', { days: ITEM_TTL_DAYS })}</p>
          </div>
        </>
      )}
    </Card>
  );
}
