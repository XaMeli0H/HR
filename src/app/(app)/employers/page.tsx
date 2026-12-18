import { Building, Plus } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Badge, buttonClass, Card, EmptyState, pageHref, PageHeader, Pagination, Table, Td, Th } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { EmployerFilters } from '@/features/employers/EmployerFilters';
import { employerFilterSchema } from '@/features/employers/schema';
import { listEmployersPage } from '@/features/employers/service';
import { EmployerStatusBadge } from '@/features/employers/EmployerStatus';
import { listActiveUsers } from '@/features/settings/service';
import { formatDate, today } from '@/lib/dates';
import { requireUser } from '@/lib/auth';

export async function generateMetadata() {
  const t = await getTranslations('employers');
  return { title: t('title') };
}

export default async function EmployersPage({ searchParams }: PageProps<'/employers'>) {
  const db = await roomDb();
  await requireUser();
  const filter = employerFilterSchema.parse(await searchParams);
  const [t, list, users] = await Promise.all([getTranslations('employers'), listEmployersPage(db, filter), listActiveUsers(db)]);
  const now = today();
  const employers = list.rows;
  const params = {
    q: filter.q,
    status: filter.status,
    userId: filter.salesUserId ? String(filter.salesUserId) : undefined,
    direction: filter.direction,
    show: filter.show,
    archived: filter.includeArchived ? '1' : undefined,
  };
  const filtered = Boolean(filter.q || filter.status || filter.salesUserId || filter.direction || filter.show);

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
        status={filter.status}
        userId={filter.salesUserId}
        direction={filter.direction}
        show={filter.show}
        users={users.map((u) => ({ id: u.id, name: u.name }))}
        hidden={list.hidden}
        showAllHref={pageHref('/employers', { ...params, archived: '1' }, 1)}
      />
      <Card>
        {employers.length === 0 ? (
          <EmptyState
            icon={<Building className="size-8" aria-hidden />}
            title={filtered || list.hidden > 0 ? t('emptyFiltered') : t('empty')}
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t('fields.name')}</Th>
                <Th>{t('fields.status')}</Th>
                <Th>{t('fields.salesUserId')}</Th>
                <Th>{t('fields.contactName')}</Th>
                <Th>{t('fields.nextContactOn')}</Th>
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
                  <Td label={t('fields.status')}>
                    <EmployerStatusBadge status={e.status} />
                  </Td>
                  <Td label={t('fields.salesUserId')} className="text-muted">{e.salesName ?? t('notSet')}</Td>
                  <Td label={t('fields.contactName')}>
                    <div>{e.contactName ?? t('notSet')}</div>
                    {e.contactPhone && (
                      <a href={`tel:${e.contactPhone.replace(/[^\d+]/g, '')}`} className="text-muted hover:text-accent text-xs">
                        {e.contactPhone}
                      </a>
                    )}
                  </Td>
                  <Td
                    label={t('fields.nextContactOn')}
                    className={e.nextContactOn && e.nextContactOn <= now ? 'text-danger font-medium' : 'text-muted'}
                  >
                    {e.nextContactOn ? `${formatDate(e.nextContactOn)}${e.nextContactTime ? ` ${e.nextContactTime}` : ''}` : t('notSet')}
                  </Td>
                  <Td label={t('fields.vacancies')}>
                    {t('vacancyCounts', { open: e.openVacancyCount, closed: e.closedVacancyCount })}
                  </Td>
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
