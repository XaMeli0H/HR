import { ChevronLeft, Pencil } from 'lucide-react';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { Badge, buttonClass, Card, PageHeader } from '@/components/ui';
import { VACANCY_CANDIDATE_STAGES } from '@/db/enums';
import { roomDb } from '@/lib/room';
import { getEmployer } from '@/features/employers/service';
import { agreedOffers } from '@/features/employers/crm';
import { EmployerStatusBadge } from '@/features/employers/EmployerStatus';
import { listCandidateOptions } from '@/features/candidates/service';
import { listPlacements } from '@/features/placements/service';
import { listRoomPeople } from '@/features/settings/service';
import { DeleteVacancyButton } from '@/features/vacancies/DeleteVacancyButton';
import { loadVacancy } from '@/features/vacancies/load';
import { PlacedCandidates } from '@/features/vacancies/PlacedCandidates';
import { bpsToPercentInput } from '@/features/vacancies/percent';
import { hiredCount, listVacancyCandidates, listVacancyFiles, listVacancyHistory, stageCounts } from '@/features/vacancies/pipeline';
import { formatSalaryRange } from '@/features/vacancies/salary';
import { STAGE_TONES } from '@/features/vacancies/stages';
import { VacancyCandidates } from '@/features/vacancies/VacancyCandidates';
import { VacancyFiles } from '@/features/vacancies/VacancyFiles';
import { VacancyHistory } from '@/features/vacancies/VacancyHistory';
import { VacancyStatusBadge } from '@/features/vacancies/StatusBadge';
import { requireUser } from '@/lib/auth';
import { daysBetween, dayOf, formatDate, today } from '@/lib/dates';
import { formatMoney } from '@/lib/money';

export async function generateMetadata({ params }: PageProps<'/vacancies/[id]'>) {
  await requireUser();
  return { title: (await loadVacancy((await params).id)).title };
}

export default async function VacancyPage({ params }: PageProps<'/vacancies/[id]'>) {
  const db = await roomDb();
  await requireUser();
  const vacancy = await loadVacancy((await params).id);
  const [t, te, td, locale, employer, placements, pipeline, files, history, people, candidateOptions, offers] = await Promise.all([
    getTranslations('vacancies'),
    getTranslations('employers'),
    getTranslations('common.directions'),
    getLocale(),
    getEmployer(db, vacancy.employerId),
    listPlacements(db, { vacancyId: vacancy.id }),
    listVacancyCandidates(db, vacancy.id),
    listVacancyFiles(db, vacancy.id),
    listVacancyHistory(db, vacancy.id),
    listRoomPeople(db),
    listCandidateOptions(db),
    agreedOffers(db, vacancy.employerId),
  ]);
  const userNames = new Map(people.map((u) => [u.id, u.name]));
  const onVacancy = new Set(pipeline.map((c) => c.candidateId));
  const counts = stageCounts(pipeline);
  const hired = hiredCount(pipeline, placements);
  const date = (d: string | null) => (d ? formatDate(d) : null);
  const openDays = vacancy.openedAt ? daysBetween(vacancy.openedAt, today()) : null;

  const salary = formatSalaryRange(vacancy, locale, {
    from: (amount) => t('salaryFromText', { amount }),
    to: (amount) => t('salaryToText', { amount }),
    basis: (b) => t(`salaryBases.${b}`),
  });
  const rows: [string, ReactNode][] = [
    ['direction', vacancy.direction ? td(vacancy.direction) : null],
    ['location', vacancy.location],
    ['headcount', vacancy.headcount],
    ['acceptedByUserId', vacancy.acceptedByUserId == null ? null : (userNames.get(vacancy.acceptedByUserId) ?? null)],
    [
      'recruiterIds',
      vacancy.recruiterIds.length === 0 ? (
        <span className="text-warning font-medium">{t('notHandedOver')}</span>
      ) : (
        vacancy.recruiterIds.map((id) => userNames.get(id) ?? `#${id}`).join(', ')
      ),
    ],
    ['salary', salary],
    ['recruitmentFee', vacancy.recruitmentFeeMinor == null ? null : formatMoney(vacancy.recruitmentFeeMinor, vacancy.salaryCurrency, locale)],
    ['commission', vacancy.defaultCommissionBps == null ? null : `${bpsToPercentInput(vacancy.defaultCommissionBps)} %`],
  ];
  const dateRows: [string, ReactNode][] = [
    ['openedAt', vacancy.openedAt ? `${formatDate(vacancy.openedAt)}${openDays != null && openDays >= 0 ? ` · ${t('openDays', { days: openDays })}` : ''}` : null],
    ['searchFrom', date(vacancy.searchFrom)],
    ['searchUntil', date(vacancy.searchUntil)],
  ];
  const workRows: [string, ReactNode][] = [
    ['employmentType', vacancy.employmentType ? t(`employmentTypes.${vacancy.employmentType}`) : null],
    ['schedule', vacancy.schedule],
    ['contactName', vacancy.contactName],
    ['contactPhone', vacancy.contactPhone ? <a href={`tel:${vacancy.contactPhone}`} className="hover:text-accent">{vacancy.contactPhone}</a> : null],
  ];
  const texts = (['requirements', 'duties', 'conditions'] as const).filter((f) => vacancy[f]);
  const list = (items: [string, ReactNode][]) => (
    <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-2 text-sm">
      {items.map(([field, value]) => (
        <div key={field} className="contents">
          <dt className="text-muted">{t(`fields.${field}` as 'fields.location')}</dt>
          <dd className="break-words">{value ?? t('notSet')}</dd>
        </div>
      ))}
    </dl>
  );

  // Same marker as the vacancies list and the vacancy form.
  const employerName =
    employer && (employer.archivedAt !== null ? t('archivedEmployer', { name: employer.name }) : employer.name);
  const employerRows: [string, ReactNode][] = [
    ['status', employer && <EmployerStatusBadge status={employer.status} />],
    ['idno', employer?.idno],
    ['address', employer?.address],
    ['contactName', employer?.contactName],
    ['contactPosition', employer?.contactPosition],
    [
      'contactPhone',
      employer?.contactPhone && (
        <a href={`tel:${employer.contactPhone.replace(/[^\d+]/g, '')}`} className="hover:text-accent">
          {employer.contactPhone}
        </a>
      ),
    ],
    [
      'contactEmail',
      employer?.contactEmail && (
        <a href={`mailto:${employer.contactEmail}`} className="hover:text-accent">
          {employer.contactEmail}
        </a>
      ),
    ],
    ['salesUserId', employer?.salesUserId == null ? null : (userNames.get(employer.salesUserId) ?? null)],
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
        <Card title={t('result.title')} className="lg:col-span-2">
          <div className="flex flex-col gap-3 text-sm">
            <p className="text-base font-medium">{t('result.hired', { hired, headcount: vacancy.headcount })}</p>
            <div className="flex flex-wrap gap-2">
              {VACANCY_CANDIDATE_STAGES.filter((s) => counts[s]).map((s) => (
                <Badge key={s} tone={STAGE_TONES[s]}>
                  {t(`pipeline.stages.${s}`)}: {counts[s]}
                </Badge>
              ))}
            </div>
            {vacancy.result ? <p className="whitespace-pre-wrap">{vacancy.result}</p> : <p className="text-muted">{t('result.none')}</p>}
          </div>
        </Card>
        <Card title={t('sections.terms')}>{list(rows)}</Card>
        <Card title={t('sections.dates')}>{list(dateRows)}</Card>
        <Card title={t('sections.work')}>{list(workRows)}</Card>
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
        {offers.length > 0 && (
          <Card title={te('offers.fields.agreedTerms')} className="lg:col-span-2">
            <ul className="flex flex-col gap-3 text-sm">
              {offers.map((o) => (
                <li key={o.id}>
                  <div className="text-muted">
                    {o.title} · {formatDate(o.sentOn)} · {te(`offerReactions.${o.reaction}`)}
                  </div>
                  <p className="whitespace-pre-wrap">{o.agreedTerms}</p>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {texts.map((f) => (
          <Card key={f} title={t(`fields.${f}`)}>
            <p className="text-sm whitespace-pre-wrap">{vacancy[f]}</p>
          </Card>
        ))}
        <div className="lg:col-span-2">
          <VacancyCandidates
            vacancyId={vacancy.id}
            rows={pipeline.map((c) => ({
              id: c.id,
              candidateId: c.candidateId,
              candidateName: c.candidateName,
              stage: c.stage,
              clientFeedback: c.clientFeedback,
            }))}
            options={candidateOptions.filter((o) => !onVacancy.has(o.id))}
          />
        </div>
        <VacancyFiles
          vacancyId={vacancy.id}
          files={files.map((f) => ({ id: f.id, fileName: f.fileName, sizeBytes: f.sizeBytes, uploadedAt: formatDate(dayOf(f.createdAt)) }))}
        />
        <VacancyHistory items={history} currency={vacancy.salaryCurrency} users={userNames} />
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
