import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Card, EmptyState, Table, Td, Th } from '@/components/ui';
import { webUrl } from './advert';
import type { SourceStats } from './stats';

/** Where the adverts come from, and what each place gave. */
export function SourcesTable({ sources }: { sources: SourceStats[] }) {
  const t = useTranslations('search.sources');
  const words = useTranslations('search.words');
  const numbers = ['received', 'repeats', 'dropped', 'findings'] as const;

  return (
    <Card title={t('tableTitle')}>
      {sources.length === 0 ? (
        <EmptyState title={t('emptyTitle')} description={t('emptyText')} />
      ) : (
        <>
          <Table label={t('tableTitle')}>
            <thead>
              <tr>
                <Th>{t('columns.source')}</Th>
                {numbers.map((column) => (
                  <Th key={column}>{t(`columns.${column}`)}</Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sources.map((source) => {
                const url = webUrl(source.url);
                return (
                  <tr key={source.id} className="hover:bg-surface-hover">
                    <Td className="font-medium wrap-anywhere">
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
                    {numbers.map((column) => (
                      <Td key={column} label={t(`columns.${column}`)}>
                        {source[column]}
                      </Td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <p className="mt-3 text-sm">
            <Link href="/search/stats" className="text-accent hover:underline">
              {t('allNumbers')}
            </Link>
          </p>
        </>
      )}
    </Card>
  );
}
