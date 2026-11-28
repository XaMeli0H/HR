import { History } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Card, EmptyState } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { loadCandidate } from '@/features/candidates/load';
import { listStageHistory } from '@/features/candidates/service';
import { requireUser } from '@/lib/auth';
import { formatDateTime } from '@/lib/dates';

export default async function CandidateHistoryPage({ params }: PageProps<'/candidates/[id]/history'>) {
  const db = await roomDb();
  await requireUser();
  const candidate = await loadCandidate((await params).id);
  const [t, history] = await Promise.all([getTranslations(), listStageHistory(db, candidate.id)]);

  return (
    <Card>
      {history.length === 0 ? (
        <EmptyState icon={<History className="size-8" aria-hidden />} title={t('candidates.history.empty')} />
      ) : (
        <ol className="flex flex-col">
          {history.toReversed().map((entry) => (
            <li key={entry.id} className="flex flex-col gap-0.5 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
              <p className="text-sm font-medium">
                {entry.fromStage
                  ? t('candidates.history.moved', {
                      from: t(`stages.${entry.fromStage}`),
                      to: t(`stages.${entry.toStage}`),
                    })
                  : t('candidates.history.created', { stage: t(`stages.${entry.toStage}`) })}
              </p>
              {entry.comment && <p className="text-sm whitespace-pre-wrap">{entry.comment}</p>}
              <p className="text-muted text-xs">
                {t('candidates.history.by', {
                  user: entry.userName,
                  date: formatDateTime(entry.at),
                })}
              </p>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
