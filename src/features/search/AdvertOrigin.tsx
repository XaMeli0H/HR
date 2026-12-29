import { useTranslations } from 'next-intl';
import { formatDay } from '@/lib/dates';
import { webUrl } from './advert';
import type { AdvertSource } from './findings';

type AdvertOriginProps = {
  source: AdvertSource;
  url: string | null;
  authorName: string | null;
  postedAt: number | null;
  receivedAt: number;
  otherSources: number;
  similar: boolean;
};

const LINK = 'text-accent hover:underline';
const OUTSIDE = { target: '_blank', rel: 'noopener noreferrer nofollow' } as const;

/**
 * Where an advert came from and when. Render it on the server (a client card gets it as a
 * ready element): in the browser `formatDay` does not know the configured time zone.
 */
export function AdvertOrigin({ source, url, authorName, postedAt, receivedAt, otherSources, similar }: AdvertOriginProps) {
  const t = useTranslations('search.item');
  const words = useTranslations('search.words');
  const sourceUrl = webUrl(source.url);
  const advertUrl = webUrl(url);

  return (
    <div className="text-muted text-sm wrap-anywhere">
      <p className="flex flex-wrap gap-x-3 gap-y-1">
        {!source.title ? (
          // Unnamed pastes share one source: a link stays with each advert, the source gets none.
          <span>{words(`sourceKinds.${source.kind}`)}</span>
        ) : sourceUrl ? (
          <a href={sourceUrl} className={LINK} {...OUTSIDE}>
            {source.title}
          </a>
        ) : (
          <span>{source.title}</span>
        )}
        {authorName && <span>{t('author', { name: authorName })}</span>}
        <span>
          {postedAt === null
            ? t('added', { date: formatDay(receivedAt) })
            : t('published', { date: formatDay(postedAt) })}
        </span>
        {advertUrl && (
          <a href={advertUrl} className={LINK} {...OUTSIDE}>
            {t('open')}
          </a>
        )}
        {otherSources > 0 && <span>{t('otherSources', { count: otherSources })}</span>}
      </p>
      {similar && <p className="mt-1">{t('similar')}</p>}
    </div>
  );
}
