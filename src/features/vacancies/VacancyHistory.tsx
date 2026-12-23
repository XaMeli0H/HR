import { History } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { Card, EmptyState } from '@/components/ui';
import { formatDate, formatDateTime } from '@/lib/dates';
import { formatMoney, type Currency } from '@/lib/money';
import type { VacancyHistoryItem } from './pipeline';

/** The vacancy's history, newest first: status changes, candidates, client feedback, files. */
export async function VacancyHistory({
  items,
  currency,
  users,
}: {
  items: VacancyHistoryItem[];
  currency: Currency;
  /** names of the room's people, for changes of the responsible people */
  users: Map<number, string>;
}) {
  const [t, locale] = await Promise.all([getTranslations('vacancies'), getLocale()]);

  function value(field: string, raw: unknown): string {
    if (raw === null || raw === undefined || raw === '') return t('notSet');
    switch (field) {
      case 'status':
        return t(`statuses.${String(raw)}` as 'statuses.new');
      case 'responsibleUserId':
      case 'acceptedByUserId':
        return users.get(Number(raw)) ?? `#${String(raw)}`;
      case 'recruiters':
        return Array.isArray(raw) && raw.length ? raw.map((id) => users.get(Number(id)) ?? `#${String(id)}`).join(', ') : t('notSet');
      case 'salaryMinor':
      case 'salaryMaxMinor':
        return formatMoney(Number(raw), currency, locale);
      case 'searchUntil':
        return formatDate(String(raw));
      case 'urgent':
        return t(raw ? 'urgentValues.yes' : 'urgentValues.no');
      default:
        return String(raw);
    }
  }

  function describe(item: VacancyHistoryItem): string {
    const d = item.data;
    const name = item.candidateName ?? t('history.unknownCandidate');
    switch (item.action) {
      case 'created':
        return t('history.created');
      case 'status':
        return t('history.status', { from: value('status', d.from), to: value('status', d.to) });
      case 'changed': {
        const field = String(d.field);
        const label =
          field === 'salaryMinor'
            ? t('fields.salaryFrom')
            : field === 'salaryMaxMinor'
              ? t('fields.salaryMax')
              : field === 'recruiters'
                ? t('fields.recruiterIds')
                : t(`fields.${field}` as 'fields.headcount');
        return t('history.changed', { field: label, from: value(field, d.from), to: value(field, d.to) });
      }
      case 'candidate_added':
        return t('history.candidateAdded', { name });
      case 'candidate_stage':
        return t('history.candidateStage', {
          name,
          from: t(`pipeline.stages.${String(d.from)}` as 'pipeline.stages.proposed'),
          to: t(`pipeline.stages.${String(d.to)}` as 'pipeline.stages.proposed'),
        });
      case 'feedback':
        return t('history.feedback', { name, text: String(d.text ?? '') });
      case 'candidate_removed':
        return t('history.candidateRemoved', { name });
      case 'file_added':
        return t('history.fileAdded', { name: String(d.fileName) });
      case 'file_removed':
        return t('history.fileRemoved', { name: String(d.fileName) });
      default:
        return item.action;
    }
  }

  return (
    <Card title={t('history.title')}>
      {items.length === 0 ? (
        <EmptyState icon={<History className="size-8" aria-hidden />} title={t('history.empty')} />
      ) : (
        <ol className="flex flex-col gap-3 text-sm">
          {items.map((item) => (
            <li key={item.id} className="border-l-2 pl-3">
              <div className="text-muted text-xs">
                {formatDateTime(item.at)}
                {item.userName ? ` · ${item.userName}` : ''}
              </div>
              <div className="break-words whitespace-pre-wrap">{describe(item)}</div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
