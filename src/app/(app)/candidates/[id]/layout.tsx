import { ChevronLeft, MessageCircle, Pencil, Phone, Send } from 'lucide-react';
import Link from 'next/link';
import { getLocale, getNow, getTranslations } from 'next-intl/server';
import { Badge, buttonClass, PageHeader, Tabs } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { contactLinks } from '@/features/candidates/contactLinks';
import { countryName } from '@/features/candidates/countries';
import { DeleteCandidateButton } from '@/features/candidates/DeleteCandidateButton';
import { BackToList } from '@/features/candidates/ListReturn';
import { loadCandidate } from '@/features/candidates/load';
import { listStageHistory } from '@/features/candidates/service';
import { StageActions, StageMoveProvider } from '@/features/candidates/StageActions';
import { StageTracker } from '@/features/candidates/StageTracker';
import { buildTracker } from '@/features/candidates/tracker';
import { StatusSelect } from '@/features/candidates/StatusSelect';
import { requireUser } from '@/lib/auth';
import { formatDay } from '@/lib/dates';

const TABS = [
  ['', 'overview'],
  ['/work', 'work'],
  ['/expenses', 'expenses'],
  ['/documents', 'documents'],
  ['/deadlines', 'deadlines'],
  ['/history', 'history'],
] as const;

export async function generateMetadata({ params }: LayoutProps<'/candidates/[id]'>) {
  await requireUser();
  const candidate = await loadCandidate((await params).id);
  return { title: `${candidate.firstName} ${candidate.lastName}` };
}

export default async function CandidateLayout({ params, children }: LayoutProps<'/candidates/[id]'>) {
  const db = await roomDb();
  await requireUser();
  const { id } = await params;
  const candidateId = Number(id);
  // History is asked for together with the candidate: the read is bound to this room, and
  // an address that names no candidate ends in "not found" from loadCandidate anyway.
  const [candidate, history, t, locale] = await Promise.all([
    loadCandidate(id),
    Number.isSafeInteger(candidateId) && candidateId > 0 ? listStageHistory(db, candidateId) : [],
    getTranslations(),
    getLocale(),
  ]);
  const tracker = buildTracker(candidate.stage, history.map((h) => ({ toStage: h.toStage, at: h.at })), (await getNow()).getTime());
  const steps = tracker.steps.map((s) => ({
    stage: s.stage,
    state: s.state,
    date: s.enteredAt === null ? null : formatDay(s.enteredAt),
  }));
  const trackerView = (
    <StageTracker
      steps={steps}
      currentIndex={tracker.currentIndex}
      stage={candidate.stage}
      daysOnCurrent={tracker.daysOnCurrent}
      completed={tracker.completed}
      status={candidate.status}
    />
  );
  const base = `/candidates/${candidate.id}`;
  const name = `${candidate.firstName} ${candidate.lastName}`;
  const links = contactLinks(candidate.phone, candidate.messenger, candidate.country);
  const quickLinks = (
    [
      [links.call, 'call', Phone, false],
      [links.whatsapp, 'whatsapp', MessageCircle, true],
      [links.telegram, 'telegram', Send, true],
    ] as const
  ).flatMap(([href, key, Icon, external]) => (href ? [{ href, key, Icon, external }] : []));

  return (
    <>
      <BackToList className="text-muted hover:text-fg mb-2 inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden />
        {t('candidates.title')}
      </BackToList>
      <PageHeader
        title={name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {countryName(candidate.country, locale)}
            <Badge tone={tracker.completed ? 'success' : 'accent'}>{t(`stages.${candidate.stage}`)}</Badge>
            {quickLinks.map(({ href, key, Icon, external }) => (
              <a
                key={key}
                href={href}
                className={buttonClass('secondary', 'sm')}
                {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
              >
                <Icon className="size-4" aria-hidden />
                {t(`contacts.quick.${key}`)}
              </a>
            ))}
          </span>
        }
        actions={
          <>
            <StatusSelect id={candidate.id} status={candidate.status} stage={candidate.stage} />
            <Link href={`${base}/edit`} className={buttonClass('secondary', 'sm')}>
              <Pencil className="size-4" aria-hidden />
              {t('candidates.edit')}
            </Link>
            <DeleteCandidateButton id={candidate.id} name={name} />
          </>
        }
      />
      {candidate.status === 'active' ? (
        <StageMoveProvider candidateId={candidate.id} stage={candidate.stage}>
          <div className="mb-4">
            <StageActions candidateId={candidate.id} stage={candidate.stage} />
          </div>
          {trackerView}
        </StageMoveProvider>
      ) : (
        trackerView
      )}
      <Tabs items={TABS.map(([path, key]) => ({ href: base + path, label: t(`candidates.tabs.${key}`) }))} />
      {children}
    </>
  );
}
