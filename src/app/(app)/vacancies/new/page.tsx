import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { listEmployerOptions } from '@/features/employers/service';
import { pickPeople } from '@/features/settings/people';
import { listRoomPeople } from '@/features/settings/service';
import { vacancyFilterSchema } from '@/features/vacancies/schema';
import { VacancyForm } from '@/features/vacancies/VacancyForm';
import { requireUser } from '@/lib/auth';

export async function generateMetadata() {
  const t = await getTranslations('vacancies');
  return { title: t('new') };
}

export default async function NewVacancyPage({ searchParams }: PageProps<'/vacancies/new'>) {
  const db = await roomDb();
  const user = await requireUser();
  const { employerId } = vacancyFilterSchema.parse(await searchParams);
  const [t, employers, people] = await Promise.all([getTranslations('vacancies'), listEmployerOptions(db), listRoomPeople(db)]);
  return (
    <>
      <PageHeader title={t('new')} />
      <VacancyForm
        employerId={employerId}
        employers={employers}
        salesPeople={pickPeople(people, 'isSales')}
        recruiters={pickPeople(people, 'isRecruiter')}
        currentUserId={user.id}
      />
    </>
  );
}
