import { ChevronLeft, Pencil } from 'lucide-react';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { Badge, buttonClass, PageHeader, Tabs } from '@/components/ui';
import { countryName } from '@/features/candidates/countries';
import { DeleteCandidateButton } from '@/features/candidates/DeleteCandidateButton';
import { BackToList } from '@/features/candidates/ListReturn';
import { loadCandidate } from '@/features/candidates/load';
import { StageActions } from '@/features/candidates/StageActions';
import { StatusSelect } from '@/features/candidates/StatusSelect';
import { requireUser } from '@/lib/auth';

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
  await requireUser();
  const [candidate, t, locale] = await Promise.all([
    loadCandidate((await params).id),
    getTranslations(),
    getLocale(),
  ]);
  const base = `/candidates/${candidate.id}`;
  const name = `${candidate.firstName} ${candidate.lastName}`;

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
            <Badge tone="accent">{t(`stages.${candidate.stage}`)}</Badge>
          </span>
        }
        actions={
          <>
            <StatusSelect id={candidate.id} status={candidate.status} />
            <Link href={`${base}/edit`} className={buttonClass('secondary', 'sm')}>
              <Pencil className="size-4" aria-hidden />
              {t('candidates.edit')}
            </Link>
            <DeleteCandidateButton id={candidate.id} name={name} />
          </>
        }
      />
      {candidate.status === 'active' && (
        <div className="mb-4">
          <StageActions candidateId={candidate.id} stage={candidate.stage} />
        </div>
      )}
      <Tabs items={TABS.map(([path, key]) => ({ href: base + path, label: t(`candidates.tabs.${key}`) }))} />
      {children}
    </>
  );
}
