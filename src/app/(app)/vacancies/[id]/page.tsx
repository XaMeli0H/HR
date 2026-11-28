import { ChevronLeft, Pencil } from 'lucide-react';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { buttonClass, Card, PageHeader } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { getEmployer } from '@/features/employers/service';
import { listPlacements } from '@/features/placements/service';
import { DeleteVacancyButton } from '@/features/vacancies/DeleteVacancyButton';
import { loadVacancy } from '@/features/vacancies/load';
import { PlacedCandidates } from '@/features/vacancies/PlacedCandidates';
import { bpsToPercentInput } from '@/features/vacancies/percent';
import { VacancyStatusBadge } from '@/features/vacancies/StatusBadge';
import { requireUser } from '@/lib/auth';
import { formatMoney } from '@/lib/money';

export async function generateMetadata({ params }: PageProps<'/vacancies/[id]'>) {
  await requireUser();
  return { title: (await loadVacancy((await params).id)).title };
}

export default async function VacancyPage({ params }: PageProps<'/vacancies/[id]'>) {
  const db = await roomDb();
  await requireUser();
  const vacancy = await loadVacancy((await params).id);
  const [t, te, locale, employer, placements] = await Promise.all([
    getTranslations('vacancies'),
    getTranslations('employers'),
    getLocale(),
    getEmployer(db, vacancy.employerId),
    listPlacements(db, { vacancyId: vacancy.id }),
  ]);

  const rows: [string, ReactNode][] = [
    ['location', vacancy.location],
    ['headcount', vacancy.headcount],
    ['salary', vacancy.salaryMinor == null ? null : formatMoney(vacancy.salaryMinor, vacancy.salaryCurrency, locale)],
    ['commission', vacancy.defaultCommissionBps == null ? null : `${bpsToPercentInput(vacancy.defaultCommissionBps)} %`],
  ];
  // Same marker as the vacancies list and the vacancy form.
  const employerName =
    employer && (employer.archivedAt !== null ? t('archivedEmployer', { name: employer.name }) : employer.name);
  const employerRows: [string, string | null | undefined][] = [
    ['idno', employer?.idno],
    ['contactName', employer?.contactName],
    ['contactPhone', employer?.contactPhone],
    ['contactEmail', employer?.contactEmail],
  ];

  return (
    <>
      <Link href="/vacancies" className="text-muted hover:text-fg mb-2 inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden />
        {t('title')}
      </Link>
      <PageHeader
        title={vacancy.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {employer && (
              <Link href={`/employers/${employer.id}`} className="hover:text-accent">
                {employerName}
              </Link>
            )}
            <VacancyStatusBadge status={vacancy.status} />
          </span>
        }
        actions={
          <>
            <Link href={`/vacancies/${vacancy.id}/edit`} className={buttonClass('secondary', 'sm')}>
              <Pencil className="size-4" aria-hidden />
              {t('edit')}
            </Link>
            <DeleteVacancyButton id={vacancy.id} title={vacancy.title} />
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t('sections.terms')}>
          <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-2 text-sm">
            {rows.map(([field, value]) => (
              <div key={field} className="contents">
                <dt className="text-muted">{t(`fields.${field}`)}</dt>
                <dd className="break-words">{value ?? t('notSet')}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card title={t('fields.employer')}>
          <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">{te('fields.name')}</dt>
            <dd className="break-words">{employerName ?? t('notSet')}</dd>
            {employerRows.map(([field, value]) => (
              <div key={field} className="contents">
                <dt className="text-muted">{te(`fields.${field}`)}</dt>
                <dd className="break-words">{value || t('notSet')}</dd>
              </div>
            ))}
          </dl>
        </Card>
        {vacancy.notes && (
          <Card title={t('fields.notes')} className="lg:col-span-2">
            <p className="text-sm whitespace-pre-wrap">{vacancy.notes}</p>
          </Card>
        )}
        <div className="lg:col-span-2">
          <PlacedCandidates placements={placements} />
        </div>
      </div>
    </>
  );
}
