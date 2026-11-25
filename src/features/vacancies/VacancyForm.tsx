'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import {
  Button,
  buttonClass,
  Card,
  Field,
  FormError,
  Input,
  MoneyInput,
  Select,
  Textarea,
  useActionForm,
} from '@/components/ui';
import { VACANCY_STATUSES } from '@/db/enums';
import { createVacancyAction, updateVacancyAction } from './actions';
import { bpsToPercentInput } from './percent';
import type { Vacancy } from './service';

type VacancyFormProps = {
  /** Absent when creating a new vacancy. */
  vacancy?: Vacancy;
  /** Non-archived employers, plus the vacancy's own employer when it is archived. */
  employers: { id: number; name: string; archived: boolean }[];
  /** Employer preselected for a new vacancy. */
  employerId?: number;
};

/** Create and edit form; after saving it opens the vacancy page. */
export function VacancyForm({ vacancy, employers, employerId }: VacancyFormProps) {
  const t = useTranslations('vacancies');
  const tc = useTranslations('common');
  const router = useRouter();
  const action = vacancy ? updateVacancyAction : createVacancyAction;
  const { onSubmit, pending, formError, fieldError } = useActionForm(action, ({ id }) =>
    router.push(`/vacancies/${id}`),
  );

  const field = (name: string, control: ReactNode, opts: { label?: string; hint?: string; className?: string } = {}) => (
    <Field
      label={opts.label ?? t(`fields.${name}`)}
      htmlFor={`vacancy-${name}`}
      error={fieldError(name)}
      hint={opts.hint}
      className={opts.className}
    >
      {control}
    </Field>
  );

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {vacancy && <input type="hidden" name="id" value={vacancy.id} />}
      <FormError message={formError} />

      <Card title={t('sections.main')}>
        <div className="grid gap-4 sm:grid-cols-2">
          {field(
            'employerId',
            <Select
              id="vacancy-employerId"
              name="employerId"
              required
              defaultValue={vacancy?.employerId ?? employerId ?? ''}
              aria-invalid={fieldError('employerId') ? true : undefined}
            >
              <option value="">{t('chooseEmployer')}</option>
              {employers.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.archived ? t('archivedEmployer', { name: e.name }) : e.name}
                </option>
              ))}
            </Select>,
          )}
          {field(
            'title',
            <Input
              id="vacancy-title"
              name="title"
              required
              defaultValue={vacancy?.title ?? ''}
              aria-invalid={fieldError('title') ? true : undefined}
            />,
          )}
          {field('location', <Input id="vacancy-location" name="location" defaultValue={vacancy?.location ?? ''} />)}
          {field(
            'headcount',
            <Input
              id="vacancy-headcount"
              name="headcount"
              type="number"
              min={1}
              step={1}
              required
              defaultValue={vacancy?.headcount ?? 1}
              aria-invalid={fieldError('headcount') ? true : undefined}
            />,
          )}
          {field(
            'status',
            <Select id="vacancy-status" name="status" defaultValue={vacancy?.status ?? 'open'}>
              {VACANCY_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`statuses.${s}`)}
                </option>
              ))}
            </Select>,
          )}
        </div>
      </Card>

      <Card title={t('sections.terms')}>
        <div className="grid gap-4 sm:grid-cols-2">
          {field(
            'salary',
            <MoneyInput
              id="vacancy-salary"
              name="salary"
              currencyName="salaryCurrency"
              defaultMinor={vacancy?.salaryMinor}
              defaultCurrency={vacancy?.salaryCurrency}
              invalid={!!fieldError('salary')}
            />,
          )}
          {field(
            'commission',
            <Input
              id="vacancy-commission"
              name="commission"
              inputMode="decimal"
              autoComplete="off"
              placeholder={t('placeholders.commission')}
              defaultValue={vacancy?.defaultCommissionBps == null ? '' : bpsToPercentInput(vacancy.defaultCommissionBps)}
              aria-invalid={fieldError('commission') ? true : undefined}
            />,
            { hint: t('hints.commission') },
          )}
          {field(
            'notes',
            <Textarea id="vacancy-notes" name="notes" rows={4} defaultValue={vacancy?.notes ?? ''} />,
            { className: 'sm:col-span-2' },
          )}
        </div>
      </Card>

      <div className="flex justify-end gap-2">
        <Link href={vacancy ? `/vacancies/${vacancy.id}` : '/vacancies'} className={buttonClass('secondary')}>
          {tc('actions.cancel')}
        </Link>
        <Button type="submit" disabled={pending}>
          {vacancy ? tc('actions.save') : tc('actions.add')}
        </Button>
      </div>
    </form>
  );
}
