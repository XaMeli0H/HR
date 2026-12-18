import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { listEmployerOptions } from '@/features/employers/service';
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
  // A deactivated person stays selectable on the vacancy they are already responsible for.
  const users = people.filter((u) => u.disabledAt === null || u.id === vacancy.responsibleUserId || u.id === vacancy.acceptedByUserId);
  return (
    <>
      <PageHeader title={t('editTitle')} />
      <VacancyForm
        vacancy={vacancy}
        employers={employers}
        users={users}
      />
    </>
  );
}
