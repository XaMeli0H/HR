import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getNow, getTranslations } from 'next-intl/server';
import { cache } from 'react';
import { searchAi } from '@/features/search/ai';
import { findingCounts } from '@/features/search/findings';
import { unreviewed } from '@/features/search/findingsView';
import { searchRoom } from '@/features/search/guard';
import { queueState } from '@/features/search/queue';
import { countRecheck } from '@/features/search/recheck';
import { RecheckBlock } from '@/features/search/RecheckBlock';
import { RequestEditor } from '@/features/search/RequestEditor';
import { parseRequestId } from '@/features/search/requestForm';
import { getRequest, type RequestWithConditions } from '@/features/search/requests';
import { RequestStateButtons } from '@/features/search/RequestStateButtons';
import { RequestNumbers, RequestStateBadge } from '@/features/search/RequestTable';
import type { VacancyOption } from '@/features/search/RequestTextStep';
import { canManageStaff } from '@/features/settings/invites';
import { getVacancy, listVacancyOptions } from '@/features/vacancies/service';

/** The AI is asked for the conditions from here, and its answer may take minutes. */
export const maxDuration = 300;

/** The request the address names, read once for the title and the page; 404 when the room has none such. */
const loadRequest = cache(async (rawId: string): Promise<RequestWithConditions> => {
  const { db } = await searchRoom();
  const id = parseRequestId(rawId);
  if (id === null) notFound();
  return (await getRequest(db, id)) ?? notFound();
});

export async function generateMetadata({ params }: PageProps<'/search/requests/[id]'>) {
  await searchRoom();
  const [t, request] = await Promise.all([getTranslations('search'), loadRequest((await params).id)]);
  return { title: `${request.title} — ${t('title')}` };
}

export default async function SearchRequestPage({ params, searchParams }: PageProps<'/search/requests/[id]'>) {
  const { db, user } = await searchRoom();
  const request = await loadRequest((await params).id);
  const [query, clock] = await Promise.all([searchParams, getNow()]);
  const created = query.created === '1';
  const now = clock.getTime();
  const [t, counts, estimate, queue, vacancies, linked, canDelete] = await Promise.all([
    getTranslations('search.requests'),
    findingCounts(db, now),
    request.state === 'active' ? countRecheck(db, request.id, now) : null,
    created ? queueState(db, now) : null,
    listVacancyOptions(db),
    request.vacancyId === null ? null : getVacancy(db, request.vacancyId),
    canManageStaff(db, user),
  ]);
  // Only what the choice shows goes to the browser: a vacancy also holds pay and commission.
  const options: VacancyOption[] = vacancies.map(({ id, title, employerName }) => ({ id, title, employerName }));
  // The vacancy of the request may be closed by now, and it is still the one chosen.
  if (linked && !options.some((option) => option.id === linked.id)) options.push({ id: linked.id, title: linked.title });

  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <div className="flex flex-col items-start gap-3">
        <Link href="/search/requests" className="text-muted hover:text-fg inline-flex items-center gap-1 text-sm">
          <ChevronLeft className="size-4" aria-hidden />
          {t('back')}
        </Link>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="text-lg font-semibold wrap-anywhere">{request.title}</h2>
          <RequestStateBadge state={request.state} />
        </div>
        <RequestNumbers id={request.id} counts={counts.get(request.id)} />
        <RequestStateButtons id={request.id} title={request.title} state={request.state} canDelete={canDelete} />
      </div>
      {estimate && (
        <RecheckBlock
          id={request.id}
          estimate={estimate}
          created={created}
          waiting={queue !== null && unreviewed(queue) > 0}
        />
      )}
      <RequestEditor
        request={request}
        vacancies={options}
        aiReady={searchAi().configured}
        roomId={db.roomId}
        userId={user.id}
      />
    </div>
  );
}
