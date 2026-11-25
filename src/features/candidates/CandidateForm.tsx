'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Button, buttonClass, Card, Field, FormError, Input, Select, Textarea, useActionForm } from '@/components/ui';
import { createCandidateAction, updateCandidateAction } from './actions';
import { CountrySelect } from './CountrySelect';
import type { Candidate } from './service';

type CandidateFormProps = {
  /** Absent when creating a new candidate. */
  candidate?: Candidate;
  users: { id: number; name: string }[];
};

type TextField = 'firstName' | 'lastName' | 'birthDate' | 'phone' | 'email' | 'messenger' | 'passportNumber'
  | 'passportExpiry' | 'source' | 'profession' | 'languages';

/** Create and edit form; after saving it opens the candidate card. */
export function CandidateForm({ candidate, users }: CandidateFormProps) {
  const t = useTranslations('candidates');
  const tc = useTranslations('common');
  const router = useRouter();
  const action = candidate ? updateCandidateAction : createCandidateAction;
  const { onSubmit, pending, formError, fieldError } = useActionForm(action, ({ id }) =>
    router.push(`/candidates/${id}`),
  );

  const field = (name: keyof Candidate, control: ReactNode, className?: string) => (
    <Field label={t(`fields.${name}`)} htmlFor={`candidate-${name}`} error={fieldError(name)} className={className}>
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
              defaultValue={candidate?.country ?? ''}
              emptyLabel={t('country.choose')}
            />,
          )}
          {input('birthDate', { type: 'date' })}
          {input('profession')}
          {input('languages', { placeholder: t('placeholders.languages') })}
        </div>
      </Card>

      <Card title={t('sections.contacts')}>
        <div className="grid gap-4 sm:grid-cols-3">
          {input('phone', { type: 'tel' })}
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
          {input('source', { placeholder: t('placeholders.source') })}
          {field(
            'responsibleUserId',
            <Select
              id="candidate-responsibleUserId"
              name="responsibleUserId"
              defaultValue={candidate?.responsibleUserId ?? ''}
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
            'notes',
            <Textarea id="candidate-notes" name="notes" rows={4} defaultValue={candidate?.notes ?? ''} />,
            'sm:col-span-2',
          )}
        </div>
      </Card>

      <div className="flex justify-end gap-2">
        <Link href={candidate ? `/candidates/${candidate.id}` : '/candidates'} className={buttonClass('secondary')}>
          {tc('actions.cancel')}
        </Link>
        <Button type="submit" disabled={pending}>
          {candidate ? tc('actions.save') : tc('actions.add')}
        </Button>
      </div>
    </form>
  );
}
