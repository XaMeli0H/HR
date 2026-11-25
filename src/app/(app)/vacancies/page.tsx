import { BriefcaseBusiness, Plus } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { buttonClass, Card, EmptyState, PageHeader } from '@/components/ui';
import { db } from '@/db';
import { listEmployers } from '@/features/employers/service';
import { vacancyFilterSchema } from '@/features/vacancies/schema';
import { listVacancies } from '@/features/vacancies/service';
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
  const [t, vacancies, employers] = await Promise.all([
    getTranslations('vacancies'),
    listVacancies(db, filter),
    listEmployers(db),
  ]);
  const filtered = Object.values(filter).some(Boolean);

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('count', { count: vacancies.length })}
        actions={
          <Link href="/vacancies/new" className={buttonClass()}>
            <Plus className="size-4" aria-hidden />
            {t('new')}
          </Link>
        }
      />
      <VacancyFilters
        filter={filter}
        employers={employers.map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))}
      />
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
