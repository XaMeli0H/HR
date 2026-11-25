import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import { db } from '@/db';
import { CandidateForm } from '@/features/candidates/CandidateForm';
import { listUsers } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';

export async function generateMetadata() {
  const t = await getTranslations('candidates');
  return { title: t('new') };
}

export default async function NewCandidatePage() {
  await requireUser();
  const [t, users] = await Promise.all([getTranslations('candidates'), listUsers(db)]);
  return (
    <>
      <PageHeader title={t('new')} />
      <CandidateForm users={users.map(({ id, name }) => ({ id, name }))} />
    </>
  );
}
