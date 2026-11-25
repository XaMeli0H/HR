import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { Card } from '@/components/ui';
import { db } from '@/db';
import { countryName } from '@/features/candidates/countries';
import { loadCandidate } from '@/features/candidates/load';
import { listUsers } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';

export default async function CandidateOverviewPage({ params }: PageProps<'/candidates/[id]'>) {
  await requireUser();
  const [candidate, t, format, locale, users] = await Promise.all([
    loadCandidate((await params).id),
    getTranslations('candidates'),
    getFormatter(),
    getLocale(),
    listUsers(db),
  ]);
  const date = (value: string | null) =>
    value && format.dateTime(new Date(`${value}T00:00:00Z`), { dateStyle: 'medium', timeZone: 'UTC' });
  const responsible = users.find((u) => u.id === candidate.responsibleUserId)?.name;

  const sections: [string, [string, ReactNode][]][] = [
    [
      'personal',
      [
        ['country', countryName(candidate.country, locale)],
        ['birthDate', date(candidate.birthDate)],
        ['profession', candidate.profession],
        ['languages', candidate.languages],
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
        ['source', candidate.source],
        ['responsibleUserId', responsible ?? t('nobody')],
        ['createdAt', format.dateTime(candidate.createdAt, { dateStyle: 'medium' })],
      ],
    ],
  ];

  return (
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
      {candidate.notes && (
        <Card title={t('fields.notes')} className="lg:col-span-2">
          <p className="text-sm whitespace-pre-wrap">{candidate.notes}</p>
        </Card>
      )}
    </div>
  );
}
