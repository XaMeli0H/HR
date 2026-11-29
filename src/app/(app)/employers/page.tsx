import { Building, Plus } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Badge, buttonClass, Card, EmptyState, pageHref, PageHeader, Pagination, Table, Td, Th } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { EmployerFilters } from '@/features/employers/EmployerFilters';
import { employerFilterSchema } from '@/features/employers/schema';
import { listEmployersPage } from '@/features/employers/service';
import { requireUser } from '@/lib/auth';

export async function generateMetadata() {
  const t = await getTranslations('employers');
  return { title: t('title') };
}

export default async function EmployersPage({ searchParams }: PageProps<'/employers'>) {
  const db = await roomDb();
  await requireUser();
  const filter = employerFilterSchema.parse(await searchParams);
  const [t, list] = await Promise.all([getTranslations('employers'), listEmployersPage(db, filter)]);
  const employers = list.rows;
  const params = { q: filter.q, archived: filter.includeArchived ? '1' : undefined };

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('count', { count: list.total })}
        actions={
          <Link href="/employers/new" className={buttonClass()}>
            <Plus className="size-4" aria-hidden />
            {t('new')}
          </Link>
        }
      />
      <EmployerFilters
        q={filter.q}
        includeArchived={filter.includeArchived}
        hidden={list.hidden}
        showAllHref={pageHref('/employers', { ...params, archived: '1' }, 1)}
      />
      <Card>
        {employers.length === 0 ? (
          <EmptyState
            icon={<Building className="size-8" aria-hidden />}
            title={filter.q || list.hidden > 0 ? t('emptyFiltered') : t('empty')}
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
                    <span className="flex flex-wrap items-center gap-2">
                      <Link href={`/employers/${e.id}`} className="hover:text-accent">
                        {e.name}
                      </Link>
                      {e.archivedAt !== null && <Badge>{t('archived')}</Badge>}
                    </span>
                  </Td>
                  <Td label={t('fields.idno')} className="text-muted">{e.idno ?? t('notSet')}</Td>
                  <Td label={t('fields.contactName')}>{e.contactName ?? t('notSet')}</Td>
                  <Td label={t('fields.contactPhone')} className="text-muted">{e.contactPhone ?? t('notSet')}</Td>
                  <Td label={t('fields.vacancies')}>{e.vacancyCount}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <Pagination page={list.page} pageCount={list.pageCount} total={list.total} pathname="/employers" params={params} />
      </Card>
    </>
  );
}
