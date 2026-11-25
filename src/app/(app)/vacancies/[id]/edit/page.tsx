import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import { db } from '@/db';
import { listEmployers } from '@/features/employers/service';
import { loadVacancy } from '@/features/vacancies/load';
import { VacancyForm } from '@/features/vacancies/VacancyForm';
import { requireUser } from '@/lib/auth';

export async function generateMetadata({ params }: PageProps<'/vacancies/[id]/edit'>) {
  await requireUser();
  const [vacancy, t] = await Promise.all([loadVacancy((await params).id), getTranslations('vacancies')]);
  return { title: `${t('editTitle')}: ${vacancy.title}` };
}

export default async function EditVacancyPage({ params }: PageProps<'/vacancies/[id]/edit'>) {
  await requireUser();
  const [vacancy, t, employers] = await Promise.all([
    loadVacancy((await params).id),
    getTranslations('vacancies'),
    listEmployers(db),
  ]);
  return (
    <>
      <PageHeader title={t('editTitle')} />
      <VacancyForm
        vacancy={vacancy}
        employers={employers.map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))}
      />
    </>
  );
}
