'use client';

import { Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Dialog, Field, FormError, Input, MoneyInput, Select, Textarea, useActionForm } from '@/components/ui';
import { bpsToPercentInput } from '@/features/vacancies/percent';
import type { Currency } from '@/lib/money';
import { createPlacementAction, updatePlacementAction } from './actions';
import type { Placement } from './service';

/** An open vacancy as offered in the select, with the terms it pre-fills. */
export type VacancyOption = {
  id: number;
  title: string;
  employerName: string;
  salaryMinor: number | null;
  salaryCurrency: Currency;
  defaultCommissionBps: number | null;
};

/** What pre-fills the fields: the placement on edit, the chosen vacancy on create. */
type Terms = {
  salaryMinor?: number | null;
  currency?: Currency;
  commissionBps?: number | null;
  commissionMonths?: number | null;
  agreedAt?: string;
  startDate?: string | null;
  notes?: string | null;
};

type FormProps =
  | { mode: 'create'; candidateId: number; vacancies: VacancyOption[]; today: string; onDone?: () => void }
  | { mode: 'edit'; placement: Placement; onDone: () => void };

function TermsFields({ terms, error }: { terms: Terms; error: (name: string) => string | undefined }) {
  const t = useTranslations('placements.fields');
  return (
    <>
      <Field label={t('salary')} htmlFor="placement-salary" error={error('salary')}>
        <MoneyInput
          id="placement-salary"
          name="salary"
          currencyName="currency"
          defaultMinor={terms.salaryMinor}
          defaultCurrency={terms.currency}
          invalid={Boolean(error('salary'))}
        />
      </Field>
      <Field label={t('commission')} htmlFor="placement-commission" error={error('commission')}>
        <Input
          id="placement-commission"
          name="commission"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={terms.commissionBps == null ? '' : bpsToPercentInput(terms.commissionBps)}
          aria-invalid={Boolean(error('commission')) || undefined}
        />
      </Field>
    </>
  );
}

/** Links a vacancy to the candidate (create) or changes the terms of the current placement (edit). */
export function PlacementForm(props: FormProps) {
  const t = useTranslations('placements');
  const tc = useTranslations('common');
  const { onSubmit, pending, formError, fieldError } = useActionForm(
    props.mode === 'create' ? createPlacementAction : updatePlacementAction,
    props.onDone,
  );
  const [vacancyId, setVacancyId] = useState('');

  const vacancy = props.mode === 'create' ? props.vacancies.find((v) => String(v.id) === vacancyId) : undefined;
  const terms: Terms =
    props.mode === 'edit'
      ? props.placement
      : {
          salaryMinor: vacancy?.salaryMinor,
          currency: vacancy?.salaryCurrency,
          commissionBps: vacancy?.defaultCommissionBps,
          agreedAt: props.today,
        };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {props.mode === 'create' ? (
        <input type="hidden" name="candidateId" value={props.candidateId} />
      ) : (
        <input type="hidden" name="id" value={props.placement.id} />
      )}
      <FormError message={formError} />
      {props.mode === 'edit' && <p className="text-muted text-sm">{t('editHint')}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        {props.mode === 'create' && (
          <Field
            label={t('fields.vacancy')}
            htmlFor="placement-vacancy"
            error={fieldError('vacancyId')}
            className="sm:col-span-2"
          >
            <Select
              id="placement-vacancy"
              name="vacancyId"
              required
              value={vacancyId}
              onChange={(event) => setVacancyId(event.target.value)}
            >
              <option value="">{t('chooseVacancy')}</option>
              {props.vacancies.map((v) => (
                <option key={v.id} value={v.id}>
                  {t('vacancyOption', { employer: v.employerName, title: v.title })}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {/* Remounted on a vacancy change so its salary and percent pre-fill the fields. */}
        <TermsFields key={vacancyId} terms={terms} error={fieldError} />
        <Field
          label={t('fields.commissionMonths')}
          htmlFor="placement-months"
          hint={t('fields.commissionMonthsHint')}
          error={fieldError('commissionMonths')}
        >
          <Input
            id="placement-months"
            name="commissionMonths"
            type="number"
            min={1}
            step={1}
            defaultValue={terms.commissionMonths ?? ''}
          />
        </Field>
        <Field label={t('fields.agreedAt')} htmlFor="placement-agreedAt" error={fieldError('agreedAt')}>
          <Input id="placement-agreedAt" name="agreedAt" type="date" required defaultValue={terms.agreedAt} />
        </Field>
        <Field label={t('fields.startDate')} htmlFor="placement-startDate" error={fieldError('startDate')}>
          <Input id="placement-startDate" name="startDate" type="date" defaultValue={terms.startDate ?? ''} />
        </Field>
        <Field label={t('fields.notes')} htmlFor="placement-notes" className="sm:col-span-2">
          <Textarea id="placement-notes" name="notes" rows={2} defaultValue={terms.notes ?? ''} />
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        {props.mode === 'edit' && (
          <Button variant="secondary" onClick={props.onDone}>
            {tc('actions.cancel')}
          </Button>
        )}
        <Button type="submit" disabled={pending}>
          {props.mode === 'create' ? t('link') : tc('actions.save')}
        </Button>
      </div>
    </form>
  );
}

/** Button with a dialog to change the terms of the current placement. */
export function EditPlacementButton({ placement }: { placement: Placement }) {
  const t = useTranslations('placements');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Pencil className="size-4" aria-hidden />
        {t('edit')}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('edit')}>
        <PlacementForm mode="edit" placement={placement} onDone={() => setOpen(false)} />
      </Dialog>
    </>
  );
}
