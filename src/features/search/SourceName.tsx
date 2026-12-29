import { useTranslations } from 'next-intl';
import { webUrl } from './advert';
import type { AdvertSource } from './findings';

/**
 * A source by its name, a link when it has a web address. One without a name is called by its kind
 * and leads nowhere: unnamed pastes share one source, and a link of theirs stays with each advert.
 */
export function SourceName({ source }: { source: Pick<AdvertSource, 'title' | 'url' | 'kind'> }) {
  const words = useTranslations('search.words');
  const url = webUrl(source.url);

  if (!source.title) return <span>{words(`sourceKinds.${source.kind}`)}</span>;
  if (!url) return <span>{source.title}</span>;
  return (
    <a href={url} className="text-accent hover:underline" target="_blank" rel="noopener noreferrer nofollow">
      {source.title}
    </a>
  );
}
