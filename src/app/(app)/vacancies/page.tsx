import { BriefcaseBusiness, Plus } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { buttonClass, Card, EmptyState, pageHref, PageHeader, Pagination } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { listEmployerOptions } from '@/features/employers/service';
import { pickPeople } from '@/features/settings/people';
import { listAssigned, listRoomPeople } from '@/features/settings/service';
import { vacancyFilterSchema } from '@/features/vacancies/schema';
import { listVacanciesPage } from '@/features/vacancies/service';
import { VacancyFilters } from '@/features/vacancies/VacancyFilters';
import { VacancyTable } from '@/features/vacancies/VacancyTable';
import { requireUser } from '@/lib/auth';

export async function generateMetadata() {
  const t = await getTranslations('vacancies');
  return { title: t('title') };
}

export default async function VacanciesPage({ searchParams }: PageProps<'/vacancies'>) {
  const db = await roomDb();
  await requireUser();
  const { page, ...filter } = vacancyFilterSchema.parse(await searchParams);
  const [t, list, employers, people, assigned] = await Promise.all([
    getTranslations('vacancies'),
    listVacanciesPage(db, { ...filter, page }),
    // Archived employers are offered in the filter only when their vacancies are shown.
    listEmployerOptions(db, filter.employerId, filter.includeArchived),
    listRoomPeople(db),
    listAssigned(db),
  ]);
  const vacancies = list.rows;
  const filtered = list.hidden > 0 || Object.values(filter).some(Boolean);
  const { includeArchived, unassigned, urgent, ...rest } = filter;
  const params = { ...rest, unassigned: unassigned ? '1' : undefined, urgent: urgent ? '1' : undefined, archived: includeArchived ? '1' : undefined };

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('count', { count: list.total })}
        actions={
          <Link href="/vacancies/new" className={buttonClass()}>
            <Plus className="size-4" aria-hidden />
            {t('new')}
          </Link>
        }
      />
      <VacancyFilters filter={filter} employers={employers} salesPeople={pickPeople(people, 'isSales', [...assigned.acceptedBy, filter.acceptedBy])} recruiters={pickPeople(people, 'isRecruiter', [...assigned.vacancyRecruiters, filter.userId])} hidden={list.hidden} showAllHref={pageHref('/vacancies', { ...params, archived: '1' }, 1)} />
      <Card>
        {vacancies.length === 0 ? (
          <EmptyState
            icon={<BriefcaseBusiness className="size-8" aria-hidden />}
            title={filtered ? t('emptyFiltered') : t('empty')}
          />
        ) : (
          <VacancyTable vacancies={vacancies} />
        )}
        <Pagination page={list.page} pageCount={list.pageCount} total={list.total} pathname="/vacancies" params={params} />
      </Card>
    </>
  );
}
