import { Plus, Users } from 'lucide-react';
import Link from 'next/link';
import { getLocale, getNow, getTranslations } from 'next-intl/server';
import { Badge, buttonClass, Card, EmptyState, pageHref, PageHeader, Pagination, Table, Td, Th } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { CandidateFilters } from '@/features/candidates/CandidateFilters';
import { RememberListQuery } from '@/features/candidates/ListReturn';
import { countryName } from '@/features/candidates/countries';
import { knownSource, parseLanguages } from '@/features/candidates/profile';
import { candidateFilterSchema } from '@/features/candidates/schema';
import { listCandidatesPage } from '@/features/candidates/service';
import { lastContacts } from '@/features/contacts/service';
import { followUpList } from '@/features/dashboard/followUps';
import { listEmployerOptions } from '@/features/employers/service';
import { pickPeople } from '@/features/settings/people';
import { getStaleDays, listAssigned, listRoomPeople } from '@/features/settings/service';
import { listVacancies } from '@/features/vacancies/service';
import { formatDate, today } from '@/lib/dates';
import { StageStrip } from '@/features/candidates/StageStrip';
import { StatusBadge } from '@/features/candidates/StatusBadge';
import { daysOnStage, daysOnStageText } from '@/features/candidates/tracker';
import { requireUser } from '@/lib/auth';

export async function generateMetadata() {
  const t = await getTranslations('candidates');
  return { title: t('title') };
}

export default async function CandidatesPage({ searchParams }: PageProps<'/candidates'>) {
  const db = await roomDb();
  await requireUser();
  const { page, ...filter } = candidateFilterSchema.parse(await searchParams);
  const { stuck, followup, ...serviceFilter } = filter;
  const now = (await getNow()).getTime();
  // The list waits for the setting (and the follow-up ids); everything else is read meanwhile.
  const staleSetting = getStaleDays(db);
  const listing = staleSetting.then(async (days) => {
    const ids = followup ? (await followUpList(db, { now, today: today(), staleDays: days })).map((r) => r.candidateId) : undefined;
    return listCandidatesPage(db, { ...serviceFilter, stuckDays: stuck ? days : undefined, ids, now, page });
  });
  const [t, locale, staleDays, list, contacts, people, vacancyList, employerList, assigned] = await Promise.all([
    getTranslations(),
    getLocale(),
    staleSetting,
    listing,
    lastContacts(db),
    listRoomPeople(db),
    listVacancies(db),
    listEmployerOptions(db, undefined, true),
    listAssigned(db),
  ]);
  const todayDate = today();
  const nameOf = new Map(people.map((u) => [u.id, u.name]));
  // The «days on stage» header toggles: default order → longest first → shortest first → default.
  const nextSort = filter.sort === undefined ? 'days' : filter.sort === 'days' ? 'days_asc' : undefined;
  const sortHref = pageHref('/candidates', { ...filter, sort: nextSort }, 1);
  const sortMark = filter.sort === 'days' ? ' ↓' : filter.sort === 'days_asc' ? ' ↑' : '';
  const candidates = list.rows;
  const filtered = list.hidden > 0 || Object.values(filter).some(Boolean);

  return (
    <>
      <PageHeader
        title={t('candidates.title')}
        description={t('candidates.count', { count: list.total })}
        actions={
          <Link href="/candidates/new" className={buttonClass()}>
            <Plus className="size-4" aria-hidden />
            {t('candidates.new')}
          </Link>
        }
      />
      {/* The card's back link returns to these filters and this page. */}
      <RememberListQuery query={pageHref('', filter, list.page)} />
      <CandidateFilters
        filter={filter}
        people={pickPeople(people, 'isRecruiter', [...assigned.candidateRecruiters, typeof filter.responsible === 'number' ? filter.responsible : null])}
        finders={pickPeople(people, 'isRecruiter', [...assigned.attractedBy, typeof filter.attracted === 'number' ? filter.attracted : null])}
        vacancies={vacancyList.map((v) => ({ id: v.id, name: `${v.title} — ${v.employerName}` }))}
        employers={employerList.map((e) => ({ id: e.id, name: e.name }))}
        hidden={list.hidden} showAllHref={pageHref('/candidates', { ...filter, status: 'all' }, 1)} />
      <Card>
        {candidates.length === 0 ? (
          <EmptyState
            icon={<Users className="size-8" aria-hidden />}
            title={filtered ? t('candidates.emptyFiltered') : t('candidates.empty')}
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t('candidates.fields.name')}</Th>
                <Th>{t('candidates.fields.country')}</Th>
                <Th>{t('candidates.fields.languageCodes')}</Th>
                <Th>{t('candidates.fields.source')}</Th>
                <Th>{t('candidates.fields.stage')}</Th>
                <Th aria-sort={filter.sort === 'days' ? 'descending' : filter.sort === 'days_asc' ? 'ascending' : undefined}>
                  <Link href={sortHref} className="hover:text-fg">
                    {t('candidates.fields.daysOnStage')}
                    {sortMark}
                  </Link>
                </Th>
                <Th>{t('candidates.fields.status')}</Th>
                <Th>{t('candidates.fields.responsibleUserId')}</Th>
                <Th>{t('candidates.fields.attractedByUserId')}</Th>
                <Th>{t('candidates.fields.passportNumber')}</Th>
                <Th>{t('contacts.fields.nextContactOn')}</Th>
              </tr>
            </thead>
            <tbody>
              {candidates.map((c) => {
                const days = daysOnStage(c.stageSince, now);
                const stale = c.status === 'active' && days > staleDays;
                const next = contacts.get(c.id)?.nextContactOn;
                return (
                <tr key={c.id} className="hover:bg-surface-hover">
                  <Td className="font-medium">
                    <Link href={`/candidates/${c.id}`} className="hover:text-accent">
                      {c.firstName} {c.lastName}
                    </Link>
                  </Td>
                  <Td label={t('candidates.fields.country')}>{countryName(c.country, locale)}</Td>
                  <Td label={t('candidates.fields.languageCodes')} className="text-muted">
                    {parseLanguages(c.languageCodes).map((l) => t(`candidates.languages.${l}`)).join(', ') || c.languages || t('candidates.notSet')}
                  </Td>
                  <Td label={t('candidates.fields.source')} className="text-muted">
                    {knownSource(c.source) === 'referral' ? t('candidates.sources.referral') : (knownSource(c.source) ?? c.source ?? t('candidates.notSet'))}
                  </Td>
                  <Td label={t('candidates.fields.stage')}>
                    <StageStrip stage={c.stage} />
                  </Td>
                  <Td label={t('candidates.fields.daysOnStage')} className={stale ? 'text-warning font-medium' : 'text-muted'}>
                    {c.status === 'active' ? daysOnStageText(t, days) : t('candidates.notSet')}
                    {stale && (
                      <>
                        {' '}
                        <Badge tone="warning">{t('candidates.stale')}</Badge>
                      </>
                    )}
                  </Td>
                  <Td label={t('candidates.fields.status')}>
                    <StatusBadge status={c.status} stage={c.stage} />
                  </Td>
                  <Td label={t('candidates.fields.responsibleUserId')} className={c.responsibleUserId === null ? 'text-muted' : undefined}>
                    {(c.responsibleUserId !== null && nameOf.get(c.responsibleUserId)) || t('candidates.nobody')}
                  </Td>
                  <Td label={t('candidates.fields.attractedByUserId')} className={c.attractedByUserId === null ? 'text-muted' : undefined}>
                    {(c.attractedByUserId !== null && nameOf.get(c.attractedByUserId)) || t('candidates.notSet')}
                  </Td>
                  <Td label={t('candidates.fields.passportNumber')} className="text-muted">{c.passportNumber ?? t('candidates.notSet')}</Td>
                  <Td label={t('contacts.fields.nextContactOn')} className={next && next < todayDate ? 'text-danger' : 'text-muted'}>
                    {next ? formatDate(next) : t('candidates.notSet')}
                  </Td>
                </tr>
                );
              })}
            </tbody>
          </Table>
        )}
        <Pagination page={list.page} pageCount={list.pageCount} total={list.total} pathname="/candidates" params={filter} />
      </Card>
    </>
  );
}
