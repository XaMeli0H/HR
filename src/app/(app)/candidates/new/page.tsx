import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { CandidateForm } from '@/features/candidates/CandidateForm';
import { pickPeople } from '@/features/settings/people';
import { listActiveUsers } from '@/features/settings/service';
import { listVacancyOptions } from '@/features/vacancies/service';
import { requireUser } from '@/lib/auth';

export async function generateMetadata() {
  const t = await getTranslations('candidates');
  return { title: t('new') };
}

export default async function NewCandidatePage() {
  const db = await roomDb();
  const user = await requireUser();
  const [t, users, vacancies] = await Promise.all([
    getTranslations('candidates'),
    listActiveUsers(db),
    listVacancyOptions(db),
  ]);
  return (
    <>
      <PageHeader title={t('new')} />
      <CandidateForm
        users={pickPeople(users, 'isRecruiter')}
        currentUserId={users.find((u) => u.id === user.id)?.isRecruiter ? user.id : undefined}
        vacancies={vacancies.map(({ id, title, employerName }) => ({ id, title, employerName }))}
      />
    </>
  );
}
