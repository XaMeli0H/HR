import { Plus, Users } from 'lucide-react';
import Link from 'next/link';
import { getLocale, getNow, getTranslations } from 'next-intl/server';
import { buttonClass, Card, EmptyState, pageHref, PageHeader, Pagination, Table, Td, Th } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { CandidateFilters } from '@/features/candidates/CandidateFilters';
import { RememberListQuery } from '@/features/candidates/ListReturn';
import { countryName } from '@/features/candidates/countries';
import { candidateFilterSchema } from '@/features/candidates/schema';
import { listCandidatesPage } from '@/features/candidates/service';
import { StageStrip } from '@/features/candidates/StageStrip';
import { StatusBadge } from '@/features/candidates/StatusBadge';
import { daysOnStage, daysOnStageText } from '@/features/candidates/tracker';
import { requireUser } from '@/lib/auth';

export async function generateMetadata() {
  const t = await getTranslations('candidates');
  return { title: t('title') };
}

export default async function CandidatesPage({ searchParams }: PageProps<'/candidates'>) {
  const db = await roomDb();
  await requireUser();
  const { page, ...filter } = candidateFilterSchema.parse(await searchParams);
  const [t, locale, list] = await Promise.all([
    getTranslations(),
    getLocale(),
    listCandidatesPage(db, { ...filter, page }),
  ]);
  const candidates = list.rows;
  const filtered = list.hidden > 0 || Object.values(filter).some(Boolean);
  const now = (await getNow()).getTime();

  return (
    <>
      <PageHeader
        title={t('candidates.title')}
        description={t('candidates.count', { count: list.total })}
        actions={
          <Link href="/candidates/new" className={buttonClass()}>
            <Plus className="size-4" aria-hidden />
            {t('candidates.new')}
          </Link>
        }
      />
      {/* The card's back link returns to these filters and this page. */}
      <RememberListQuery query={pageHref('', filter, list.page)} />
      <CandidateFilters filter={filter} hidden={list.hidden} showAllHref={pageHref('/candidates', { ...filter, status: 'all' }, 1)} />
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
                  <Td label={t('candidates.fields.country')}>{countryName(c.country, locale)}</Td>
                  <Td label={t('candidates.fields.stage')}>
                    <StageStrip stage={c.stage} />
                  </Td>
                  <Td label={t('candidates.fields.daysOnStage')} className="text-muted">{c.status === 'active' ? daysOnStageText(t, daysOnStage(c.stageSince, now)) : t('candidates.notSet')}</Td>
                  <Td label={t('candidates.fields.status')}>
                    <StatusBadge status={c.status} stage={c.stage} />
                  </Td>
                  <Td label={t('candidates.fields.passportNumber')} className="text-muted">{c.passportNumber ?? t('candidates.notSet')}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <Pagination page={list.page} pageCount={list.pageCount} total={list.total} pathname="/candidates" params={filter} />
      </Card>
    </>
  );
}
