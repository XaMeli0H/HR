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
import { EMPLOYMENT_TYPES, SALARY_BASES, RECRUITMENT_DIRECTIONS, VACANCY_STATUSES } from '@/db/enums';
import { minorToInput } from '@/lib/money';
import { createVacancyAction, updateVacancyAction } from './actions';
import { bpsToPercentInput } from './percent';
import type { Vacancy } from './service';

type VacancyFormProps = {
  /** Absent when creating a new vacancy. */
  vacancy?: Vacancy;
  /** Non-archived employers, plus the vacancy's own employer when it is archived. */
  employers: { id: number; name: string; archived: boolean }[];
  /** People who take vacancies from clients. */
  salesPeople: { id: number; name: string }[];
  /** People who can be made responsible for the vacancy. */
  recruiters: { id: number; name: string }[];
  /** Employer preselected for a new vacancy. */
  employerId?: number;
  /** The signed-in user: by default the one who took the new vacancy from the client. */
  currentUserId?: number;
};

/** Create and edit form; after saving it opens the vacancy page. */
export function VacancyForm({ vacancy, employers, salesPeople, recruiters, employerId, currentUserId }: VacancyFormProps) {
  const t = useTranslations('vacancies');
  const td = useTranslations('common.directions');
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
  const text = (name: keyof Vacancy & string, opts: { type?: string; className?: string } = {}) =>
    field(
      name,
      <Input
        id={`vacancy-${name}`}
        name={name}
        type={opts.type}
        defaultValue={(vacancy?.[name] as string | null | undefined) ?? ''}
        aria-invalid={fieldError(name) ? true : undefined}
      />,
      { className: opts.className },
    );
  const area = (name: keyof Vacancy & string, rows = 4) =>
    field(
      name,
      <Textarea id={`vacancy-${name}`} name={name} rows={rows} defaultValue={(vacancy?.[name] as string | null | undefined) ?? ''} />,
      { className: 'sm:col-span-2' },
    );
  const amount = (name: string, minor: number | null | undefined) =>
    field(
      name,
      <Input
        id={`vacancy-${name}`}
        name={name}
        inputMode="decimal"
        autoComplete="off"
        defaultValue={minor == null ? '' : minorToInput(minor)}
        aria-invalid={fieldError(name) ? true : undefined}
      />,
      { hint: t('hints.sameCurrency') },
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
          {text('location')}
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
            <Select id="vacancy-status" name="status" defaultValue={vacancy?.status ?? 'new'}>
              {VACANCY_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`statuses.${s}`)}
                </option>
              ))}
            </Select>,
          )}
          {field(
            'direction',
            <Select
              id="vacancy-direction"
              name="direction"
              required
              defaultValue={vacancy?.direction ?? ''}
              aria-invalid={fieldError('direction') ? true : undefined}
            >
              <option value="" disabled>
                {t('chooseDirection')}
              </option>
              {RECRUITMENT_DIRECTIONS.map((d) => (
                <option key={d} value={d}>
                  {td(d)}
                </option>
              ))}
            </Select>,
          )}
          {field(
            'acceptedByUserId',
            <Select
              id="vacancy-acceptedByUserId"
              name="acceptedByUserId"
              required={!vacancy || vacancy.acceptedByUserId !== null}
              defaultValue={vacancy ? (vacancy.acceptedByUserId ?? '') : (salesPeople.find((u) => u.id === currentUserId)?.id ?? '')}
              aria-invalid={fieldError('acceptedByUserId') ? true : undefined}
            >
              <option value="">{t('choosePerson')}</option>
              {salesPeople.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>,
          )}
          {field(
            'responsibleUserId',
            <Select
              id="vacancy-responsibleUserId"
              name="responsibleUserId"
              required={!vacancy || vacancy.responsibleUserId !== null}
              defaultValue={vacancy?.responsibleUserId ?? ''}
              aria-invalid={fieldError('responsibleUserId') ? true : undefined}
            >
              <option value="">{t('choosePerson')}</option>
              {recruiters.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>,
          )}
          <label className="flex items-center gap-2 self-end pb-2 text-sm font-medium">
            <input type="checkbox" name="urgent" value="1" defaultChecked={vacancy?.urgent ?? false} className="accent-accent size-4" />
            {t('fields.urgent')}
          </label>
        </div>
      </Card>

      <Card title={t('sections.dates')}>
        <div className="grid gap-4 sm:grid-cols-3">
          {field(
            'openedAt',
            <Input id="vacancy-openedAt" name="openedAt" type="date" defaultValue={vacancy?.openedAt ?? ''} />,
            { hint: vacancy ? undefined : t('hints.openedAt') },
          )}
          {text('searchFrom', { type: 'date' })}
          {text('searchUntil', { type: 'date' })}
        </div>
      </Card>

      <Card title={t('sections.work')}>
        <div className="grid gap-4 sm:grid-cols-2">
          {field(
            'employmentType',
            <Select id="vacancy-employmentType" name="employmentType" defaultValue={vacancy?.employmentType ?? ''}>
              <option value="">{t('notChosen')}</option>
              {EMPLOYMENT_TYPES.map((e) => (
                <option key={e} value={e}>
                  {t(`employmentTypes.${e}`)}
                </option>
              ))}
            </Select>,
          )}
          {text('schedule')}
          {area('requirements')}
          {area('duties')}
          {area('conditions')}
          {text('contactName')}
          {text('contactPhone', { type: 'tel' })}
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
            { label: t('fields.salaryFrom') },
          )}
          {amount('salaryMax', vacancy?.salaryMaxMinor)}
          {field(
            'salaryBasis',
            <Select id="vacancy-salaryBasis" name="salaryBasis" defaultValue={vacancy?.salaryBasis ?? ''}>
              <option value="">{t('notChosen')}</option>
              {SALARY_BASES.map((b) => (
                <option key={b} value={b}>
                  {t(`salaryBases.${b}`)}
                </option>
              ))}
            </Select>,
          )}
          {amount('recruitmentFee', vacancy?.recruitmentFeeMinor)}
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
          {area('notes')}
          {vacancy && area('result', 3)}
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
