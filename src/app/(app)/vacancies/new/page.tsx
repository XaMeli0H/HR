import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import { db } from '@/db';
import { listEmployers } from '@/features/employers/service';
import { vacancyFilterSchema } from '@/features/vacancies/schema';
import { VacancyForm } from '@/features/vacancies/VacancyForm';
import { requireUser } from '@/lib/auth';

export async function generateMetadata() {
  const t = await getTranslations('vacancies');
  return { title: t('new') };
}

export default async function NewVacancyPage({ searchParams }: PageProps<'/vacancies/new'>) {
  await requireUser();
  const { employerId } = vacancyFilterSchema.parse(await searchParams);
  const [t, employers] = await Promise.all([getTranslations('vacancies'), listEmployers(db)]);
  return (
    <>
      <PageHeader title={t('new')} />
      <VacancyForm
        employerId={employerId}
        employers={employers.map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))}
      />
    </>
  );
}
