import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Badge, Card } from '@/components/ui';
import { formatDay } from '@/lib/dates';
import { AdvertOrigin } from './AdvertOrigin';
import { AdvertText } from './AdvertText';
import { DeleteItemButton } from './DeleteItemButton';
import { FindingButtons } from './FindingButtons';
import type { Finding } from './findings';
import {
  againWord,
  answerTone,
  contactHref,
  excludeDoubt,
  findingsHref,
  isUnreviewedByHand,
  waitingWord,
  type FindingsQuery,
} from './findingsView';

type FindingCardProps = {
  finding: Finding;
  query: FindingsQuery;
  /** the owner of the room and the host delete adverts */
  canDelete: boolean;
};

// «no» is met too: a person marked the advert good and the review turned it down.
const VERDICT_TONES = { fits: 'success', maybe: 'warning', no: 'danger' } as const;

/** One finding, in the order a person reads it; drawn on the server, the buttons live in the browser. */
export function FindingCard({ finding, query, canDelete }: FindingCardProps) {
  const t = useTranslations('search.findings');
  const words = useTranslations('search.words');
  const { verdict, state, request, answers, contacts, facts, toClarify, ratedAt, ratedByName } = finding;
  const doubt = excludeDoubt(verdict, answers);
  const ratedLine =
    finding.rating === 'none' || ratedAt === null
      ? null
      : ratedByName
        ? t('ratedBy', { name: ratedByName, date: formatDay(ratedAt) })
        : t('ratedOn', { date: formatDay(ratedAt) });
  // The buttons keep what was pressed. A list read again with other marks starts them anew from those.
  const marks = [finding.rating, finding.hidden, ratedAt].join();

  return (
    <Card>
      <FindingButtons
        key={marks}
        id={finding.id}
        requestId={request.id}
        rating={finding.rating}
        reason={finding.ratingReason}
        hidden={finding.hidden}
        inHidden={query.show === 'hidden'}
        byHand={isUnreviewedByHand(finding)}
        ratedLine={ratedLine}
      >
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            {verdict === null ? (
              <Badge>{t(waitingWord(state, request.state))}</Badge>
            ) : (
              <Badge tone={VERDICT_TONES[verdict]}>{words(`verdicts.${verdict}`)}</Badge>
            )}
            <h2 className="min-w-0 font-medium wrap-anywhere">
              <Link
                href={findingsHref({ show: query.show, requestId: request.id, page: 1 })}
                className="hover:text-accent"
              >
                {request.title}
              </Link>
            </h2>
            {verdict !== null && state !== 'done' && (
              <span className="text-muted text-sm">{t(againWord(state, request.state))}</span>
            )}
          </div>
          {finding.outdated && <p className="text-muted text-sm">{t('outdated')}</p>}
        </div>

        <AdvertOrigin
          source={finding.source}
          url={finding.url}
          authorName={finding.authorName}
          postedAt={finding.postedAt}
          receivedAt={finding.receivedAt}
          otherSources={finding.otherSources}
          similar={finding.similar}
        />

        {finding.explanation && <p className="max-w-prose text-sm wrap-anywhere">{finding.explanation}</p>}

        <AdvertText text={finding.text} />

        {(contacts.length > 0 || facts.length > 0) && (
          <ul className="flex flex-col gap-1 text-sm wrap-anywhere">
            {contacts.map((contact, i) => {
              const href = contactHref(contact);
              return (
                <li key={`contact-${i}`}>
                  <span className="text-muted">{words(`contactTypes.${contact.type}`)}: </span>
                  {href ? (
                    <a
                      href={href}
                      className="text-accent inline-block py-1 font-medium hover:underline sm:py-0"
                      {...(href.startsWith('http') ? { target: '_blank', rel: 'noopener noreferrer nofollow' } : {})}
                    >
                      {contact.value}
                    </a>
                  ) : (
                    <span className="font-medium">{contact.value}</span>
                  )}
                </li>
              );
            })}
            {facts.map((fact, i) => (
              <li key={`fact-${i}`}>
                {/* Typed as the request has it: capitalised like the labels of the contacts, the words stay. */}
                <span className="text-muted inline-block first-letter:uppercase">{fact.key}:</span> {fact.value}
              </li>
            ))}
          </ul>
        )}

        {(toClarify || doubt) && (
          <div className="bg-warning-soft rounded-md px-3 py-2 text-sm wrap-anywhere">
            {toClarify && (
              <p>
                <span className="font-medium">{t('clarify')}</span> {toClarify}
              </p>
            )}
            {doubt && <p className={toClarify ? 'mt-1' : undefined}>{t('excludeDoubt')}</p>}
          </div>
        )}

        {(answers.length > 0 || canDelete) && (
          <details>
            <summary className="text-muted hover:text-fg cursor-pointer py-1 text-sm">{t('checks')}</summary>
            {answers.length === 0 && <p className="text-muted mt-2 text-sm">{t('notChecked')}</p>}
            <ul className="mt-2 flex flex-col gap-3 text-sm wrap-anywhere">
              {answers.map((answer) => (
                <li key={answer.conditionId}>
                  <p>
                    <span className="text-muted">{words(`conditionKinds.${answer.kind}`)}: </span>
                    {answer.text}{' '}
                    <Badge tone={answerTone(answer.kind, answer.answer)}>{words(`answers.${answer.answer}`)}</Badge>
                  </p>
                  {answer.quote && <p className="text-muted mt-0.5">{t('quote', { quote: answer.quote })}</p>}
                </li>
              ))}
            </ul>
            {canDelete && (
              <div className="mt-3">
                <DeleteItemButton id={finding.itemId} />
              </div>
            )}
          </details>
        )}
      </FindingButtons>
    </Card>
  );
}
