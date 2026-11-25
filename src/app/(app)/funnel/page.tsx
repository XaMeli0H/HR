import Link from 'next/link';
import { getLocale, getNow, getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import { db } from '@/db';
import { countryName } from '@/features/candidates/countries';
import { daysSince } from '@/features/candidates/days';
import { listCandidates } from '@/features/candidates/service';
import { StageActions } from '@/features/candidates/StageActions';
import { requireUser } from '@/lib/auth';
import { STAGES } from '@/lib/stages';

export async function generateMetadata() {
  const t = await getTranslations('candidates.funnel');
  return { title: t('title') };
}

export default async function FunnelPage() {
  await requireUser();
  const [t, locale, candidates] = await Promise.all([
    getTranslations(),
    getLocale(),
    listCandidates(db, { status: 'active' }),
  ]);
  const now = (await getNow()).getTime();
  // Longest on the stage first: they most likely need attention.
  const columns = STAGES.map((stage) => ({
    stage,
    items: candidates.filter((c) => c.stage === stage).sort((a, b) => a.stageSince - b.stageSince),
  }));

  return (
    <>
      <PageHeader title={t('candidates.funnel.title')} description={t('candidates.funnel.description')} />
      <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-4 md:-mx-6 md:px-6">
        {columns.map(({ stage, items }) => (
          <section key={stage} className="bg-surface flex w-56 shrink-0 flex-col rounded-lg border">
            <header className="flex items-center justify-between gap-2 border-b px-3 py-2">
              <h2 className="text-sm font-semibold">{t(`stages.${stage}`)}</h2>
              <span className="text-muted text-xs">{items.length}</span>
            </header>
            <ul className="flex flex-col gap-2 p-2">
              {items.length === 0 && <li className="text-muted px-1 py-2 text-sm">{t('candidates.funnel.empty')}</li>}
              {items.map((c) => (
                <li key={c.id} className="bg-bg flex flex-col gap-2 rounded-md border p-2.5">
                  <div className="min-w-0">
                    <Link
                      href={`/candidates/${c.id}`}
                      className="hover:text-accent line-clamp-2 text-sm font-medium break-words"
                    >
                      {c.firstName} {c.lastName}
                    </Link>
                    <p className="text-muted text-xs">
                      {countryName(c.country, locale)} · {t('candidates.days', { count: daysSince(c.stageSince, now) })}
                    </p>
                  </div>
                  <StageActions candidateId={c.id} stage={c.stage} compact />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
