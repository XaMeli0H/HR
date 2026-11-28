import { BriefcaseBusiness, ChevronLeft, Pencil, Plus } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { Badge, buttonClass, Card, EmptyState, PageHeader } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { ArchiveEmployerButton } from '@/features/employers/ArchiveEmployerButton';
import { DeleteEmployerButton } from '@/features/employers/DeleteEmployerButton';
import { loadEmployer } from '@/features/employers/load';
import { listVacancies } from '@/features/vacancies/service';
import { VacancyTable } from '@/features/vacancies/VacancyTable';
import { requireUser } from '@/lib/auth';
import { formatDay } from '@/lib/dates';

export async function generateMetadata({ params }: PageProps<'/employers/[id]'>) {
  await requireUser();
  return { title: (await loadEmployer((await params).id)).name };
}

export default async function EmployerPage({ params }: PageProps<'/employers/[id]'>) {
  const db = await roomDb();
  await requireUser();
  const employer = await loadEmployer((await params).id);
  const [t, tv, vacancies] = await Promise.all([
    getTranslations('employers'),
    getTranslations('vacancies'),
    listVacancies(db, { employerId: employer.id }),
  ]);

  const sections: [string, [string, ReactNode][]][] = [
    [
      'details',
      [
        ['idno', employer.idno],
        ['address', employer.address],
        ['createdAt', formatDay(employer.createdAt)],
      ],
    ],
    [
      'contact',
      [
        ['contactName', employer.contactName],
        ['contactPhone', employer.contactPhone],
        ['contactEmail', employer.contactEmail],
      ],
    ],
  ];

  return (
    <>
      <Link href="/employers" className="text-muted hover:text-fg mb-2 inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden />
        {t('title')}
      </Link>
      <PageHeader
        title={employer.name}
        description={
          employer.archivedAt !== null && (
            <Badge>{t('archivedSince', { date: formatDay(employer.archivedAt) })}</Badge>
          )
        }
        actions={
          <>
            <ArchiveEmployerButton id={employer.id} name={employer.name} archived={employer.archivedAt !== null} />
            <Link href={`/employers/${employer.id}/edit`} className={buttonClass('secondary', 'sm')}>
              <Pencil className="size-4" aria-hidden />
              {t('edit')}
            </Link>
            <DeleteEmployerButton id={employer.id} name={employer.name} />
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        {sections.map(([section, rows]) => (
          <Card key={section} title={t(`sections.${section}`)}>
            <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-2 text-sm">
              {rows.map(([field, value]) => (
                <div key={field} className="contents">
                  <dt className="text-muted">{t(`fields.${field}`)}</dt>
                  <dd className="break-words">{value || t('notSet')}</dd>
                </div>
              ))}
            </dl>
          </Card>
        ))}
        {employer.notes && (
          <Card title={t('fields.notes')} className="lg:col-span-2">
            <p className="text-sm whitespace-pre-wrap">{employer.notes}</p>
          </Card>
        )}
        <Card
          title={t('vacanciesTitle')}
          className="lg:col-span-2"
          actions={
            employer.archivedAt === null && (
              <Link href={`/vacancies/new?employerId=${employer.id}`} className={buttonClass('secondary', 'sm')}>
                <Plus className="size-4" aria-hidden />
                {tv('new')}
              </Link>
            )
          }
        >
          {vacancies.length === 0 ? (
            <EmptyState icon={<BriefcaseBusiness className="size-8" aria-hidden />} title={t('vacanciesEmpty')} />
          ) : (
            <VacancyTable vacancies={vacancies} showEmployer={false} />
          )}
        </Card>
      </div>
    </>
  );
}
