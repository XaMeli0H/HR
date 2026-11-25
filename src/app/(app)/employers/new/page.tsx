import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import { EmployerForm } from '@/features/employers/EmployerForm';
import { requireUser } from '@/lib/auth';

export async function generateMetadata() {
  const t = await getTranslations('employers');
  return { title: t('new') };
}

export default async function NewEmployerPage() {
  await requireUser();
  const t = await getTranslations('employers');
  return (
    <>
      <PageHeader title={t('new')} />
      <EmployerForm />
    </>
  );
}
