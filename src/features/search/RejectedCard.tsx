import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui';
import { AdvertOrigin } from './AdvertOrigin';
import { AdvertText } from './AdvertText';
import { DeleteItemButton } from './DeleteItemButton';
import type { Rejected } from './findings';
import { PromoteForm } from './PromoteForm';
import { rejectionReason, type PromoteChoice, type ReasonLine } from './rejectedView';

type RejectedCardProps = {
  rejected: Rejected;
  options: PromoteChoice[];
  initial: number | undefined;
  /** the owner of the room and the host delete adverts */
  canDelete: boolean;
};

/** One rejected advert, compact; drawn on the server, the buttons live in the browser. */
export function RejectedCard({ rejected, options, initial, canDelete }: RejectedCardProps) {
  return (
    <Card>
      <div className="flex flex-col gap-3">
        <AdvertOrigin
          source={rejected.source}
          url={rejected.url}
          authorName={rejected.authorName}
          postedAt={rejected.postedAt}
          receivedAt={rejected.receivedAt}
          otherSources={rejected.otherSources}
          similar={rejected.similar}
        />
        <AdvertText text={rejected.text} />
        <Reason rejected={rejected} />
        <div className="border-t pt-3">
          <PromoteForm
            itemId={rejected.itemId}
            options={options}
            initial={initial}
            remove={canDelete ? <DeleteItemButton id={rejected.itemId} /> : null}
          />
        </div>
      </div>
    </Card>
  );
}

function Reason({ rejected }: { rejected: Rejected }) {
  const t = useTranslations('search.rejected');
  const reason = rejectionReason(rejected);

  if (reason.kind === 'failed') return <p className="bg-warning-soft rounded-md px-3 py-2 text-sm">{t('failed')}</p>;
  if (reason.kind === 'screen') return <p className="text-muted text-sm">{t('screen')}</p>;

  const lines = (list: ReasonLine[]) => (
    <ul className="flex flex-col gap-1 text-sm wrap-anywhere">
      {list.map((line) => (
        <li key={line.matchId}>
          <span className="font-medium">{line.title}:</span>{' '}
          <span className="text-muted">{line.status === 'explained' ? line.explanation : t(`review.${line.status}`)}</span>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="max-w-prose">
      {lines(reason.first)}
      {reason.more.length > 0 && (
        <details>
          <summary className="text-muted hover:text-fg cursor-pointer py-1 text-sm">
            {t('more', { count: reason.more.length })}
          </summary>
          {lines(reason.more)}
        </details>
      )}
    </div>
  );
}
