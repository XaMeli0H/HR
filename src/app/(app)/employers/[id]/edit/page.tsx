import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import { EmployerForm } from '@/features/employers/EmployerForm';
import { loadEmployer } from '@/features/employers/load';
import { requireUser } from '@/lib/auth';

export async function generateMetadata({ params }: PageProps<'/employers/[id]/edit'>) {
  await requireUser();
  const [employer, t] = await Promise.all([loadEmployer((await params).id), getTranslations('employers')]);
  return { title: `${t('editTitle')}: ${employer.name}` };
}

export default async function EditEmployerPage({ params }: PageProps<'/employers/[id]/edit'>) {
  await requireUser();
  const [employer, t] = await Promise.all([loadEmployer((await params).id), getTranslations('employers')]);
  return (
    <>
      <PageHeader title={t('editTitle')} />
      <EmployerForm employer={employer} />
    </>
  );
}
