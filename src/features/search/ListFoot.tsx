import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { buttonClass } from '@/components/ui';

type ListFootProps = {
  list: { next: number | null; fromStart: boolean };
  /** the address of the list from below the card `after`, or from its start */
  href: (after?: number) => string;
  /** how many there are in all, or that this is the end */
  note: string;
};

/** Below a list that is read on from its last card and so has no page numbers. Nothing when it all fits on one page. */
export async function ListFoot({ list: { next, fromStart }, href, note }: ListFootProps) {
  if (next === null && fromStart) return null;
  const t = await getTranslations('search.findings');
  return (
    <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-sm">
      {next !== null && (
        <Link href={href(next)} className={buttonClass('secondary')}>
          {t('next')}
        </Link>
      )}
      <p className="text-muted">{note}</p>
      {!fromStart && (
        <Link href={href()} className={buttonClass('ghost')}>
          {t('toStart')}
        </Link>
      )}
    </div>
  );
}
