import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import { EmployerForm } from '@/features/employers/EmployerForm';
import { pickPeople } from '@/features/settings/people';
import { listActiveUsers } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';
import { roomDb } from '@/lib/room';

export async function generateMetadata() {
  const t = await getTranslations('employers');
  return { title: t('new') };
}

export default async function NewEmployerPage() {
  const db = await roomDb();
  const user = await requireUser();
  const [t, users] = await Promise.all([getTranslations('employers'), listActiveUsers(db)]);
  return (
    <>
      <PageHeader title={t('new')} />
      <EmployerForm users={pickPeople(users, 'isSales')} currentUserId={user.id} />
    </>
  );
}
