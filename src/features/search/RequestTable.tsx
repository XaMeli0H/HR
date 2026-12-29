import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Badge, Table, Td, Th } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { FindingCounts } from './findings';
import { findingsHref } from './findingsView';
import { RequestStateButtons } from './RequestStateButtons';
import type { SearchRequest, SearchRequestState } from './types';

const TONES = { active: 'success', paused: 'warning', archived: 'neutral' } as const satisfies Record<
  SearchRequestState,
  string
>;

/** The findings counted at a request. The hidden ones are not: they were put away on purpose. */
const COUNTED = ['new', 'good', 'bad'] as const;

/**
 * A number in a card on a phone: big enough for a finger, 8px away from the next one (with the gap
 * of the card). The wide table keeps its low rows.
 */
const CARD_NUMBER =
  'max-sm:my-0.5 max-sm:inline-flex max-sm:min-h-8 max-sm:min-w-8 max-sm:items-center max-sm:justify-end';

/** How many findings of each kind a request has, with the name of the kind and the way to them. */
function useNumbers() {
  const t = useTranslations('search.requests');
  const words = useTranslations('search.words');
  const number = new Intl.NumberFormat(useLocale());
  const labels = { new: t('columns.new'), good: words('ratings.good'), bad: words('ratings.bad') };

  // A request nothing was found for is not among the counts.
  return (id: number, counts: FindingCounts | undefined) =>
    COUNTED.map((show) => {
      const count = counts?.[show] ?? 0;
      return {
        show,
        label: labels[show],
        text: number.format(count),
        href: count > 0 ? findingsHref({ show, requestId: id, page: 1 }) : null,
      };
    });
}

export function RequestStateBadge({ state }: { state: SearchRequestState }) {
  const words = useTranslations('search.words');
  return (
    // The buttons beside it change it: the new state is their answer, and it is read out.
    <span role="status">
      <Badge tone={TONES[state]}>{words(`requestStates.${state}`)}</Badge>
    </span>
  );
}

/** The numbers of one request, on its own page. */
export function RequestNumbers({ id, counts }: { id: number; counts: FindingCounts | undefined }) {
  const numbers = useNumbers();
  return (
    <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
      {numbers(id, counts).map(({ show, label, text, href }) => (
        <li key={show}>
          {href ? (
            <Link href={href} className="text-accent inline-flex min-h-8 items-center tabular-nums hover:underline">
              {label}: {text}
            </Link>
          ) : (
            <span className="text-muted inline-flex min-h-8 items-center tabular-nums">
              {label}: {text}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

type RequestTableProps = {
  label: string;
  requests: SearchRequest[];
  counts: ReadonlyMap<number, FindingCounts>;
  canDelete: boolean;
};

/** Requests with their state, what they found and what can be done with them. */
export function RequestTable({ label, requests, counts, canDelete }: RequestTableProps) {
  const t = useTranslations('search.requests');
  const words = useTranslations('search.words');
  const numbers = useNumbers();

  return (
    <Table label={label}>
      <thead>
        <tr>
          <Th>{t('columns.request')}</Th>
          <Th>{t('columns.state')}</Th>
          <Th>{t('columns.new')}</Th>
          <Th>{words('ratings.good')}</Th>
          <Th>{words('ratings.bad')}</Th>
          <Th />
        </tr>
      </thead>
      <tbody>
        {requests.map((request) => (
          <tr key={request.id} className="hover:bg-surface-hover">
            <Td className="font-medium wrap-anywhere sm:min-w-48">
              <Link href={`/search/requests/${request.id}`} className="text-accent hover:underline">
                {request.title}
              </Link>
              <span className="text-muted block text-xs font-normal">{words(`requestKinds.${request.kind}`)}</span>
            </Td>
            <Td label={t('columns.state')}>
              <RequestStateBadge state={request.state} />
            </Td>
            {/* The name of a column stays level with the middle of the taller number on a phone. */}
            {numbers(request.id, counts.get(request.id)).map(({ show, label: name, text, href }) => (
              <Td key={show} label={name} className="tabular-nums max-sm:before:py-2">
                {href ? (
                  <Link
                    href={href}
                    aria-label={`${name}: ${text}`}
                    className={cn('text-accent hover:underline', CARD_NUMBER)}
                  >
                    {text}
                  </Link>
                ) : (
                  <span className={cn('text-muted', CARD_NUMBER)}>{text}</span>
                )}
              </Td>
            ))}
            <Td actions>
              <RequestStateButtons
                id={request.id}
                title={request.title}
                state={request.state}
                canDelete={canDelete}
                inTable
              />
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
