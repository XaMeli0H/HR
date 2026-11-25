import { Plus, Users } from 'lucide-react';
import Link from 'next/link';
import { getLocale, getNow, getTranslations } from 'next-intl/server';
import { buttonClass, Card, EmptyState, PageHeader, Table, Td, Th } from '@/components/ui';
import { db } from '@/db';
import { CandidateFilters } from '@/features/candidates/CandidateFilters';
import { countryName } from '@/features/candidates/countries';
import { daysSince } from '@/features/candidates/days';
import { candidateFilterSchema } from '@/features/candidates/schema';
import { listCandidates } from '@/features/candidates/service';
import { StatusBadge } from '@/features/candidates/StatusBadge';
import { requireUser } from '@/lib/auth';

export async function generateMetadata() {
  const t = await getTranslations('candidates');
  return { title: t('title') };
}

export default async function CandidatesPage({ searchParams }: PageProps<'/candidates'>) {
  await requireUser();
  const filter = candidateFilterSchema.parse(await searchParams);
  const [t, locale, candidates] = await Promise.all([getTranslations(), getLocale(), listCandidates(db, filter)]);
  const filtered = Object.values(filter).some(Boolean);
  const now = (await getNow()).getTime();

  return (
    <>
      <PageHeader
        title={t('candidates.title')}
        description={t('candidates.count', { count: candidates.length })}
        actions={
          <Link href="/candidates/new" className={buttonClass()}>
            <Plus className="size-4" aria-hidden />
            {t('candidates.new')}
          </Link>
        }
      />
      <CandidateFilters filter={filter} />
      <Card>
        {candidates.length === 0 ? (
          <EmptyState
            icon={<Users className="size-8" aria-hidden />}
            title={filtered ? t('candidates.emptyFiltered') : t('candidates.empty')}
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t('candidates.fields.name')}</Th>
                <Th>{t('candidates.fields.country')}</Th>
                <Th>{t('candidates.fields.stage')}</Th>
                <Th>{t('candidates.fields.daysOnStage')}</Th>
                <Th>{t('candidates.fields.status')}</Th>
                <Th>{t('candidates.fields.passportNumber')}</Th>
              </tr>
            </thead>
            <tbody>
              {candidates.map((c) => (
                <tr key={c.id} className="hover:bg-surface-hover">
                  <Td className="font-medium">
                    <Link href={`/candidates/${c.id}`} className="hover:text-accent">
                      {c.firstName} {c.lastName}
                    </Link>
                  </Td>
                  <Td>{countryName(c.country, locale)}</Td>
                  <Td>{t(`stages.${c.stage}`)}</Td>
                  <Td className="text-muted">{t('candidates.days', { count: daysSince(c.stageSince, now) })}</Td>
                  <Td>
                    <StatusBadge status={c.status} />
                  </Td>
                  <Td className="text-muted">{c.passportNumber ?? t('candidates.notSet')}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
