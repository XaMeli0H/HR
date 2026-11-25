import { Building, Plus } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { buttonClass, Card, EmptyState, PageHeader, Table, Td, Th } from '@/components/ui';
import { db } from '@/db';
import { EmployerFilters } from '@/features/employers/EmployerFilters';
import { employerFilterSchema } from '@/features/employers/schema';
import { listEmployers } from '@/features/employers/service';
import { requireUser } from '@/lib/auth';

export async function generateMetadata() {
  const t = await getTranslations('employers');
  return { title: t('title') };
}

export default async function EmployersPage({ searchParams }: PageProps<'/employers'>) {
  await requireUser();
  const filter = employerFilterSchema.parse(await searchParams);
  const [t, employers] = await Promise.all([getTranslations('employers'), listEmployers(db, filter)]);

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('count', { count: employers.length })}
        actions={
          <Link href="/employers/new" className={buttonClass()}>
            <Plus className="size-4" aria-hidden />
            {t('new')}
          </Link>
        }
      />
      <EmployerFilters q={filter.q} />
      <Card>
        {employers.length === 0 ? (
          <EmptyState
            icon={<Building className="size-8" aria-hidden />}
            title={filter.q ? t('emptyFiltered') : t('empty')}
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t('fields.name')}</Th>
                <Th>{t('fields.idno')}</Th>
                <Th>{t('fields.contactName')}</Th>
                <Th>{t('fields.contactPhone')}</Th>
                <Th>{t('fields.vacancies')}</Th>
              </tr>
            </thead>
            <tbody>
              {employers.map((e) => (
                <tr key={e.id} className="hover:bg-surface-hover">
                  <Td className="font-medium">
                    <Link href={`/employers/${e.id}`} className="hover:text-accent">
                      {e.name}
                    </Link>
                  </Td>
                  <Td className="text-muted">{e.idno ?? t('notSet')}</Td>
                  <Td>{e.contactName ?? t('notSet')}</Td>
                  <Td className="text-muted">{e.contactPhone ?? t('notSet')}</Td>
                  <Td>{e.vacancyCount}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
