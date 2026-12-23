'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState, type ReactNode } from 'react';
import { useRoomId } from '@/components/shell/RoomContext';
import { Button, buttonClass, Card, CheckboxGroup, Field, FormError, Input, MoneyInput, Select, Textarea, useActionForm } from '@/components/ui';
import { ACCEPT_ATTRIBUTE, MAX_UPLOAD_MB } from '@/features/documents/files';
import { uploadDocument } from '@/features/documents/upload';
import type { DocumentType } from '@/db/enums';
import { ROOM_FIELD } from '@/lib/room-field';
import { createCandidateAction, updateCandidateAction } from './actions';
import { CountrySelect } from './CountrySelect';
import { countryName } from './countries';
import { PhoneInput } from './PhoneInput';
import { CANDIDATE_LANGUAGES, CANDIDATE_SOURCES, countryFromText, isMainCountry, knownSource, OTHER, parseLanguages } from './profile';
import type { Candidate } from './service';

type CandidateFormProps = {
  /** Absent when creating a new candidate. */
  candidate?: Candidate;
  /** Recruiters to choose from. */
  users: { id: number; name: string }[];
  /** The signed-in recruiter: responsible for the new candidate by default. */
  currentUserId?: number;
  /** Active vacancies to pick from; create mode only. */
  vacancies?: { id: number; title: string; employerName: string }[];
};

type TextField = 'firstName' | 'lastName' | 'birthDate' | 'phone' | 'email' | 'messenger' | 'passportNumber'
  | 'passportExpiry';

/** Create and edit form; after saving it opens the candidate card. */
export function CandidateForm({ candidate, users, currentUserId, vacancies = [] }: CandidateFormProps) {
  const td = useTranslations('documents');
  const t = useTranslations('candidates');
  const tc = useTranslations('common');
  // Upload errors come back as full keys (documents.errors.*, common.errors.*).
  const tr = useTranslations();
  const router = useRouter();
  const action = candidate ? updateCandidateAction : createCandidateAction;
  const roomId = useRoomId();
  const cvRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const otherRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const locale = useLocale();
  const savedCountry = candidate?.country ?? '';
  const [country, setCountry] = useState(savedCountry && !isMainCountry(savedCountry) ? OTHER : savedCountry);
  const [countryOther, setCountryOther] = useState(country === OTHER ? countryName(savedCountry, locale) : '');
  const [source, setSource] = useState<string>(candidate?.source ? (knownSource(candidate.source) ?? OTHER) : '');
  /** Set when the candidate was created but some files could not be attached. */
  const [uploadIssue, setUploadIssue] = useState<{ id: number; errors: string[] }>();

  /** Files are sent one by one after the candidate exists; the candidate is never lost if one fails. */
  async function uploadFiles(candidateId: number): Promise<string[]> {
    const picks: [DocumentType, FileList | null | undefined][] = [
      ['cv', cvRef.current?.files],
      ['photo', photoRef.current?.files],
      ['other', otherRef.current?.files],
    ];
    const errors: string[] = [];
    for (const [type, files] of picks) {
      for (const file of Array.from(files ?? [])) {
        const form = new FormData();
        form.set('candidateId', String(candidateId));
        form.set('type', type);
        form.set('file', file);
        if (roomId !== undefined) form.set(ROOM_FIELD, String(roomId));
        const result = await uploadDocument(form);
        if (!result.ok) errors.push(`${file.name}: ${tr(result.error)}`);
      }
    }
    return errors;
  }

  const { onSubmit, pending, formError, fieldError } = useActionForm(action, async ({ id }) => {
    if (candidate) return router.push(`/candidates/${id}`);
    setUploading(true);
    const errors = await uploadFiles(id);
    setUploading(false);
    if (errors.length === 0) return router.push(`/candidates/${id}`);
    setUploadIssue({ id, errors });
  });

  const field = (name: string, control: ReactNode, className?: string, hint?: string) => (
    <Field label={t(`fields.${name}`)} htmlFor={`candidate-${name}`} error={fieldError(name)} className={className} hint={hint}>
      {control}
    </Field>
  );
  const input = (name: TextField, props: { type?: string; required?: boolean; placeholder?: string } = {}) =>
    field(
      name,
      <Input
        id={`candidate-${name}`}
        name={name}
        defaultValue={candidate?.[name] ?? ''}
        aria-invalid={fieldError(name) ? true : undefined}
        {...props}
      />,
    );

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {candidate && <input type="hidden" name="id" value={candidate.id} />}
      <FormError message={formError} />
      {uploadIssue && (
        <div role="alert" className="border-danger text-danger flex flex-col gap-2 rounded-md border p-3 text-sm">
          <p>{t('uploadFailed')}</p>
          <ul className="list-disc pl-5">
            {uploadIssue.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
          <Link href={`/candidates/${uploadIssue.id}`} className={buttonClass('secondary')}>
            {t('openCreated')}
          </Link>
        </div>
      )}

      <Card title={t('sections.personal')}>
        <div className="grid gap-4 sm:grid-cols-2">
          {input('firstName', { required: true })}
          {input('lastName', { required: true })}
          {field(
            'country',
            <CountrySelect
              id="candidate-country"
              name="country"
              required
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              emptyLabel={t('country.choose')}
            />,
          )}
          {country === OTHER &&
            field(
              'countryOther',
              <Input
                id="candidate-countryOther"
                name="countryOther"
                required
                maxLength={100}
                value={countryOther}
                onChange={(e) => setCountryOther(e.target.value)}
                aria-invalid={fieldError('countryOther') ? true : undefined}
              />,
            )}
          {input('birthDate', { type: 'date' })}
          {field(
            'languageCodes',
            <CheckboxGroup
              id="candidate-languageCodes"
              name="languageCodes"
              label={t('fields.languageCodes')}
              options={CANDIDATE_LANGUAGES.map((l) => ({ value: l, label: t(`languages.${l}`) }))}
              defaultValue={parseLanguages(candidate?.languageCodes)}
            />,
            undefined,
            candidate?.languages ? t('languagesBefore', { text: candidate.languages }) : undefined,
          )}
        </div>
      </Card>

      <Card title={t('sections.contacts')}>
        <div className="grid gap-4 sm:grid-cols-3">
          {field(
            'phone',
            <PhoneInput
              id="candidate-phone"
              name="phone"
              defaultValue={candidate?.phone ?? ''}
              country={country === OTHER ? countryFromText(countryOther) : country}
              invalid={Boolean(fieldError('phone'))}
            />,
          )}
          {input('email', { type: 'email' })}
          {input('messenger', { placeholder: t('placeholders.messenger') })}
        </div>
      </Card>

      <Card title={t('sections.passport')}>
        <div className="grid gap-4 sm:grid-cols-2">
          {input('passportNumber')}
          {input('passportExpiry', { type: 'date' })}
        </div>
      </Card>

      <Card title={t('sections.work')}>
        <div className="grid gap-4 sm:grid-cols-2">
          {field(
            'source',
            <Select id="candidate-source" name="source" value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="">{t('sources.choose')}</option>
              {CANDIDATE_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {s === 'referral' ? t('sources.referral') : s}
                </option>
              ))}
              <option value={OTHER}>{t('sources.other')}</option>
            </Select>,
          )}
          {source === OTHER &&
            field(
              'sourceOther',
              <Input
                id="candidate-sourceOther"
                name="sourceOther"
                required
                maxLength={200}
                defaultValue={knownSource(candidate?.source) ? '' : (candidate?.source ?? '')}
                aria-invalid={fieldError('sourceOther') ? true : undefined}
              />,
            )}
          {field(
            'attractedByUserId',
            <Select
              id="candidate-attractedByUserId"
              name="attractedByUserId"
              defaultValue={(candidate ? candidate.attractedByUserId : currentUserId) ?? ''}
              aria-invalid={fieldError('attractedByUserId') ? true : undefined}
            >
              <option value="">{t('notChosen')}</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>,
          )}
          <Field label={t('fields.desiredSalary')} htmlFor="candidate-desiredSalary" error={fieldError('desiredSalary')}>
            <MoneyInput
              id="candidate-desiredSalary"
              name="desiredSalary"
              currencyName="desiredSalaryCurrency"
              defaultMinor={candidate?.desiredSalaryMinor}
              defaultCurrency={candidate?.desiredSalaryCurrency ?? undefined}
              invalid={!!fieldError('desiredSalary')}
            />
          </Field>
          {!candidate && (
            <Field label={t('fields.vacancy')} htmlFor="candidate-vacancyId" error={fieldError('vacancyId')}>
              <Select id="candidate-vacancyId" name="vacancyId" defaultValue="">
                <option value="">{t('noVacancy')}</option>
                {vacancies.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title} — {v.employerName}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {field(
            'responsibleUserId',
            <Select
              id="candidate-responsibleUserId"
              name="responsibleUserId"
              defaultValue={(candidate ? candidate.responsibleUserId : currentUserId) ?? ''}
            >
              <option value="">{t('nobody')}</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>,
          )}
          {field(
            'experience',
            <Textarea id="candidate-experience" name="experience" rows={4} defaultValue={candidate?.experience ?? ''} />,
            'sm:col-span-2',
          )}
          {field(
            'notes',
            <Textarea id="candidate-notes" name="notes" rows={4} defaultValue={candidate?.notes ?? ''} />,
            'sm:col-span-2',
          )}
        </div>
      </Card>

      {!candidate && (
        <Card title={t('sections.files')}>
          <div className="grid gap-4 sm:grid-cols-3">
            {(
              [
                ['cv', cvRef, false, t('fields.cvFile')],
                ['photo', photoRef, false, t('fields.photoFile')],
                ['other', otherRef, true, t('fields.otherFiles')],
              ] as const
            ).map(([key, ref, multiple, label]) => (
              <Field key={key} label={label} htmlFor={`candidate-file-${key}`} hint={td('fileHint', { max: MAX_UPLOAD_MB })}>
                <Input
                  id={`candidate-file-${key}`}
                  ref={ref}
                  type="file"
                  multiple={multiple || undefined}
                  accept={ACCEPT_ATTRIBUTE}
                  className="h-auto py-1.5"
                />
              </Field>
            ))}
          </div>
        </Card>
      )}

      <div className="flex justify-end gap-2">
        <Link href={candidate ? `/candidates/${candidate.id}` : '/candidates'} className={buttonClass('secondary')}>
          {tc('actions.cancel')}
        </Link>
        <Button type="submit" disabled={pending || uploading || !!uploadIssue}>
          {candidate ? tc('actions.save') : tc('actions.add')}
        </Button>
      </div>
    </form>
  );
}
