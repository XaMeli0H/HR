import { BriefcaseBusiness, Plus } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { buttonClass, Card, EmptyState, PageHeader } from '@/components/ui';
import { db } from '@/db';
import { listEmployerOptions } from '@/features/employers/service';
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
  await requireUser();
  const filter = vacancyFilterSchema.parse(await searchParams);
  const [t, list, employers] = await Promise.all([
    getTranslations('vacancies'),
    listVacanciesPage(db, filter),
    // Archived employers are offered in the filter only when their vacancies are shown.
    listEmployerOptions(db, filter.employerId, filter.includeArchived),
  ]);
  const vacancies = list.rows;
  const filtered = list.hidden > 0 || Object.values(filter).some(Boolean);
  const showAll = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filter, includeArchived: undefined, archived: '1' })) {
    if (value) showAll.set(key, String(value));
  }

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
      <VacancyFilters filter={filter} employers={employers} hidden={list.hidden} showAllHref={`/vacancies?${showAll}`} />
      <Card>
        {vacancies.length === 0 ? (
          <EmptyState
            icon={<BriefcaseBusiness className="size-8" aria-hidden />}
            title={filtered ? t('emptyFiltered') : t('empty')}
          />
        ) : (
          <VacancyTable vacancies={vacancies} />
        )}
      </Card>
    </>
  );
}
