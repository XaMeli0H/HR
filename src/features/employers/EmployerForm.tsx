'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Button, buttonClass, Card, Field, FormError, Input, Textarea, useActionForm } from '@/components/ui';
import { createEmployerAction, updateEmployerAction } from './actions';
import type { Employer } from './service';

type TextField = 'name' | 'idno' | 'address' | 'contactName' | 'contactPhone' | 'contactEmail';

/** Create and edit form; after saving it opens the employer card. */
export function EmployerForm({ employer }: { employer?: Employer }) {
  const t = useTranslations('employers');
  const tc = useTranslations('common');
  const router = useRouter();
  const action = employer ? updateEmployerAction : createEmployerAction;
  const { onSubmit, pending, formError, fieldError } = useActionForm(action, ({ id }) =>
    router.push(`/employers/${id}`),
  );

  const field = (name: keyof Employer, control: ReactNode, className?: string) => (
    <Field label={t(`fields.${name}`)} htmlFor={`employer-${name}`} error={fieldError(name)} className={className}>
      {control}
    </Field>
  );
  const input = (name: TextField, props: { type?: string; required?: boolean } = {}) =>
    field(
      name,
      <Input
        id={`employer-${name}`}
        name={name}
        defaultValue={employer?.[name] ?? ''}
        aria-invalid={fieldError(name) ? true : undefined}
        {...props}
      />,
    );

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {employer && <input type="hidden" name="id" value={employer.id} />}
      <FormError message={formError} />

      <Card title={t('sections.details')}>
        <div className="grid gap-4 sm:grid-cols-2">
          {input('name', { required: true })}
          {input('idno')}
          {field('address', <Input id="employer-address" name="address" defaultValue={employer?.address ?? ''} />, 'sm:col-span-2')}
        </div>
      </Card>

      <Card title={t('sections.contact')}>
        <div className="grid gap-4 sm:grid-cols-3">
          {input('contactName')}
          {input('contactPhone', { type: 'tel' })}
          {input('contactEmail', { type: 'email' })}
        </div>
      </Card>

      <Card title={t('fields.notes')}>
        {field('notes', <Textarea id="employer-notes" name="notes" rows={4} defaultValue={employer?.notes ?? ''} />)}
      </Card>

      <div className="flex justify-end gap-2">
        <Link href={employer ? `/employers/${employer.id}` : '/employers'} className={buttonClass('secondary')}>
          {tc('actions.cancel')}
        </Link>
        <Button type="submit" disabled={pending}>
          {employer ? tc('actions.save') : tc('actions.add')}
        </Button>
      </div>
    </form>
  );
}
