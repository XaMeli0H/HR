import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { listEmployerOptions } from '@/features/employers/service';
import { pickPeople } from '@/features/settings/people';
import { listRoomPeople } from '@/features/settings/service';
import { loadVacancy } from '@/features/vacancies/load';
import { VacancyForm } from '@/features/vacancies/VacancyForm';
import { requireUser } from '@/lib/auth';

export async function generateMetadata({ params }: PageProps<'/vacancies/[id]/edit'>) {
  await requireUser();
  const [vacancy, t] = await Promise.all([loadVacancy((await params).id), getTranslations('vacancies')]);
  return { title: `${t('editTitle')}: ${vacancy.title}` };
}

export default async function EditVacancyPage({ params }: PageProps<'/vacancies/[id]/edit'>) {
  const db = await roomDb();
  await requireUser();
  const [vacancy, t] = await Promise.all([loadVacancy((await params).id), getTranslations('vacancies')]);
  // An already linked archived employer stays selectable on its own vacancy.
  const [employers, people] = await Promise.all([listEmployerOptions(db, vacancy.employerId), listRoomPeople(db)]);
  return (
    <>
      <PageHeader title={t('editTitle')} />
      <VacancyForm
        vacancy={vacancy}
        employers={employers}
        salesPeople={pickPeople(people, 'isSales', [vacancy.acceptedByUserId])}
        recruiters={pickPeople(people, 'isRecruiter', [vacancy.responsibleUserId])}
      />
    </>
  );
}
