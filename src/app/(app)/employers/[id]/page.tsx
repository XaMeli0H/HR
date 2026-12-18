import { BriefcaseBusiness, ChevronLeft, Pencil, Plus } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { Badge, buttonClass, Card, EmptyState, PageHeader } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { ArchiveEmployerButton } from '@/features/employers/ArchiveEmployerButton';
import { directionSummary, listInteractions, listOffers } from '@/features/employers/crm';
import { DeleteEmployerButton } from '@/features/employers/DeleteEmployerButton';
import { DirectionSummaryTable } from '@/features/employers/DirectionSummaryTable';
import { EmployerOffers } from '@/features/employers/EmployerOffers';
import { ChangeStatusButton, EmployerStatusBadge } from '@/features/employers/EmployerStatus';
import { InteractionLog } from '@/features/employers/InteractionLog';
import { loadEmployer } from '@/features/employers/load';
import { listActiveUsers } from '@/features/settings/service';
import { isVacancyActive } from '@/db/enums';
import { listVacancies } from '@/features/vacancies/service';
import { VacancyTable } from '@/features/vacancies/VacancyTable';
import { requireUser } from '@/lib/auth';
import { formatDate, formatDateTime, formatDay, nowTime, today as todayDate } from '@/lib/dates';

export async function generateMetadata({ params }: PageProps<'/employers/[id]'>) {
  await requireUser();
  return { title: (await loadEmployer((await params).id)).name };
}

function phoneHref(phone: string) {
  return `tel:${phone.replace(/[^\d+]/g, '')}`;
}

export default async function EmployerPage({ params }: PageProps<'/employers/[id]'>) {
  const db = await roomDb();
  const user = await requireUser();
  const employer = await loadEmployer((await params).id);
  const [t, tv, vacancies, interactions, offers, summary, users] = await Promise.all([
    getTranslations('employers'),
    getTranslations('vacancies'),
    listVacancies(db, { employerId: employer.id }),
    listInteractions(db, employer.id),
    listOffers(db, employer.id),
    directionSummary(db, { employerId: employer.id }),
    listActiveUsers(db),
  ]);
  const today = todayDate();
  const archived = employer.archivedAt !== null;
  const salesName = users.find((u) => u.id === employer.salesUserId)?.name ?? null;
  const openCount = vacancies.filter((v) => isVacancyActive(v.status)).length;
  const overdue = employer.nextContactOn !== null && employer.nextContactOn < today;

  const sections: [string, [string, ReactNode][]][] = [
    [
      'contact',
      [
        ['contactName', employer.contactName],
        ['contactPosition', employer.contactPosition],
        [
          'contactPhone',
          employer.contactPhone && (
            <a href={phoneHref(employer.contactPhone)} className="text-accent hover:underline">
              {employer.contactPhone}
            </a>
          ),
        ],
        [
          'contactEmail',
          employer.contactEmail && (
            <a href={`mailto:${employer.contactEmail}`} className="text-accent hover:underline">
              {employer.contactEmail}
            </a>
          ),
        ],
        ['address', employer.address],
        ['idno', employer.idno],
      ],
    ],
    [
      'sales',
      [
        ['status', <EmployerStatusBadge key="s" status={employer.status} />],
        ...(employer.status === 'refused'
          ? ([
              [
                'refusalReason',
                employer.refusalReason &&
                  [t(`refusalReasons.${employer.refusalReason}`), employer.refusalComment].filter(Boolean).join(': '),
              ],
            ] as [string, ReactNode][])
          : []),
        [
          'nextContactOn',
          employer.nextContactOn && (
            <span className={overdue ? 'text-danger font-medium' : undefined}>
              {formatDate(employer.nextContactOn)}
              {employer.nextContactTime && ` ${employer.nextContactTime}`}
              {overdue && ` (${t('history.overdue')})`}
            </span>
          ),
        ],
        ['salesUserId', salesName],
        ['interest', employer.interest && t(`interests.${employer.interest}`)],
        ['firstContactOn', employer.firstContactOn && formatDate(employer.firstContactOn)],
        ['source', employer.source],
        ['createdAt', formatDay(employer.createdAt)],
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
          <span className="flex flex-wrap items-center gap-2">
            <EmployerStatusBadge status={employer.status} />
            {archived && <Badge>{t('archivedSince', { date: formatDay(employer.archivedAt!) })}</Badge>}
          </span>
        }
        actions={
          <>
            {!archived && <ChangeStatusButton employerId={employer.id} status={employer.status} today={today} />}
            <ArchiveEmployerButton id={employer.id} name={employer.name} archived={archived} />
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
        <Card title={t('history.title')} className="lg:col-span-2">
          <InteractionLog
            employerId={employer.id}
            today={today}
            now={nowTime()}
            currentUserId={user.id}
            users={users.map((u) => ({ id: u.id, name: u.name }))}
            archived={archived}
            entries={interactions.map((e) => ({
              id: e.id,
              when: formatDateTime(e.at),
              type: e.type,
              direction: e.direction,
              result: e.result,
              comment: e.comment,
              nextContactOn: e.nextContactOn,
              nextContactTime: e.nextContactTime,
              userName: e.userName,
            }))}
          />
        </Card>
        <Card title={t('offers.title')} className="lg:col-span-2">
          <EmployerOffers
            employerId={employer.id}
            today={today}
            archived={archived}
            offers={offers.map((o) => ({
              id: o.id,
              title: o.title,
              direction: o.direction,
              sentOn: o.sentOn,
              reaction: o.reaction,
              reactionComment: o.reactionComment,
              agreedTerms: o.agreedTerms,
              fileName: o.fileName,
              userName: o.userName,
            }))}
          />
        </Card>
        <Card
          title={t('vacanciesCount', { open: openCount, closed: vacancies.length - openCount })}
          className="lg:col-span-2"
          actions={
            !archived && (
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
            <div className="flex flex-col gap-4">
              <DirectionSummaryTable summary={summary} />
              <VacancyTable vacancies={vacancies} showEmployer={false} />
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
