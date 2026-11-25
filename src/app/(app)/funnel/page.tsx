import Link from 'next/link';
import { getLocale, getNow, getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import { db } from '@/db';
import { countryName } from '@/features/candidates/countries';
import { daysSince } from '@/features/candidates/days';
import { listFunnelColumns } from '@/features/candidates/service';
import { StageActions } from '@/features/candidates/StageActions';
import { requireUser } from '@/lib/auth';

export async function generateMetadata() {
  const t = await getTranslations('candidates.funnel');
  return { title: t('title') };
}

export default async function FunnelPage() {
  await requireUser();
  // Active candidates only; longest on the stage first: they most likely need attention.
  const [t, locale, columns] = await Promise.all([getTranslations(), getLocale(), listFunnelColumns(db)]);
  const now = (await getNow()).getTime();

  return (
    <>
      <PageHeader title={t('candidates.funnel.title')} description={t('candidates.funnel.description')} />
      <div className="relative -mx-4 flex gap-3 overflow-x-auto px-4 pb-4 md:-mx-6 md:px-6">
        {columns.map(({ stage, total, items }) => (
          <section key={stage} className="bg-surface flex w-56 shrink-0 flex-col rounded-lg border">
            <header className="flex items-center justify-between gap-2 border-b px-3 py-2">
              <h2 className="text-sm font-semibold">{t(`stages.${stage}`)}</h2>
              <span className="text-muted text-xs">{total}</span>
            </header>
            {total > items.length && (
              <Link
                href={`/candidates?stage=${stage}`}
                className="text-accent border-b px-3 py-1.5 text-xs hover:underline"
              >
                {t('candidates.funnel.showAll', { shown: items.length, count: total })}
              </Link>
            )}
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
