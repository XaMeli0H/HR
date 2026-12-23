import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { Card } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { countryName } from '@/features/candidates/countries';
import { knownSource, parseLanguages } from '@/features/candidates/profile';
import { loadCandidate } from '@/features/candidates/load';
import { ContactLog } from '@/features/contacts/ContactLog';
import { listContacts } from '@/features/contacts/service';
import { listRoomPeople } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';
import { formatDate, formatDay, today } from '@/lib/dates';
import { formatMoney } from '@/lib/money';

export default async function CandidateOverviewPage({ params }: PageProps<'/candidates/[id]'>) {
  const db = await roomDb();
  await requireUser();
  const candidate = await loadCandidate((await params).id);
  const [t, locale, users, contacts, tContacts] = await Promise.all([
    getTranslations('candidates'),
    getLocale(),
    listRoomPeople(db),
    listContacts(db, candidate.id),
    getTranslations('contacts'),
  ]);
  const date = (value: string | null) => value && formatDate(value);
  const responsible = users.find((u) => u.id === candidate.responsibleUserId)?.name;

  const attractedBy = users.find((u) => u.id === candidate.attractedByUserId)?.name;
  const languages = parseLanguages(candidate.languageCodes).map((l) => t(`languages.${l}`)).join(', ');
  const source = knownSource(candidate.source);

  const sections: [string, [string, ReactNode][]][] = [
    [
      'personal',
      [
        ['country', countryName(candidate.country, locale)],
        ['birthDate', date(candidate.birthDate)],
        ['languageCodes', languages],
        // Written before these fields left the form; shown while there is something to show.
        ...(candidate.languages ? [['languages', candidate.languages] as [string, ReactNode]] : []),
        ...(candidate.profession ? [['profession', candidate.profession] as [string, ReactNode]] : []),
      ],
    ],
    [
      'contacts',
      [
        ['phone', candidate.phone],
        ['email', candidate.email],
        ['messenger', candidate.messenger],
      ],
    ],
    [
      'passport',
      [
        ['passportNumber', candidate.passportNumber],
        ['passportExpiry', date(candidate.passportExpiry)],
      ],
    ],
    [
      'work',
      [
        ['source', source === 'referral' ? t('sources.referral') : (source ?? candidate.source)],
        ['attractedByUserId', attractedBy],
        [
          'desiredSalary',
          candidate.desiredSalaryMinor != null &&
            formatMoney(candidate.desiredSalaryMinor, candidate.desiredSalaryCurrency ?? 'MDL', locale),
        ],
        ['responsibleUserId', responsible ?? t('nobody')],
        ['createdAt', formatDay(candidate.createdAt)],
      ],
    ],
  ];

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {candidate.status === 'rejected' && (
        <Card title={t('fields.rejectionReason')} className="lg:col-span-2">
          <p className="text-sm font-medium">
            {candidate.rejectionReason ? t(`rejectionReasons.${candidate.rejectionReason}`) : t('notSet')}
          </p>
          {candidate.rejectionComment && (
            <p className="text-muted mt-1 text-sm whitespace-pre-wrap">{candidate.rejectionComment}</p>
          )}
        </Card>
      )}
      <Card title={tContacts('title')} className="lg:col-span-2">
        <ContactLog candidateId={candidate.id} today={today()} contacts={contacts} />
      </Card>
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
      {candidate.experience && (
        <Card title={t('fields.experience')} className="lg:col-span-2">
          <p className="text-sm whitespace-pre-wrap">{candidate.experience}</p>
        </Card>
      )}
      {candidate.notes && (
        <Card title={t('fields.notes')} className="lg:col-span-2">
          <p className="text-sm whitespace-pre-wrap">{candidate.notes}</p>
        </Card>
      )}
    </div>
  );
}
