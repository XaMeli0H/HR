import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import { EmployerForm } from '@/features/employers/EmployerForm';
import { loadEmployer } from '@/features/employers/load';
import { pickPeople } from '@/features/settings/people';
import { listRoomPeople } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';
import { roomDb } from '@/lib/room';

export async function generateMetadata({ params }: PageProps<'/employers/[id]/edit'>) {
  await requireUser();
  const [employer, t] = await Promise.all([loadEmployer((await params).id), getTranslations('employers')]);
  return { title: `${t('editTitle')}: ${employer.name}` };
}

export default async function EditEmployerPage({ params }: PageProps<'/employers/[id]/edit'>) {
  const db = await roomDb();
  await requireUser();
  const [employer, t, users] = await Promise.all([
    loadEmployer((await params).id),
    getTranslations('employers'),
    listRoomPeople(db),
  ]);
  return (
    <>
      <PageHeader title={t('editTitle')} />
      <EmployerForm employer={employer} users={pickPeople(users, 'isSales', [employer.salesUserId])} />
    </>
  );
}
