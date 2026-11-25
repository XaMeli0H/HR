'use client';

import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Dialog, Field, FormError, Input, MoneyInput, Select, Textarea, useActionForm } from '@/components/ui';
import { REIMBURSEMENT_PAYERS } from '@/db/enums';
import { addReimbursementAction } from './actions';

type Props = {
  candidateId: number;
  today: string;
  /** The candidate's reimbursable expenses, already labelled. */
  expenses: { id: number; label: string }[];
};

function ReimbursementForm({ candidateId, today, expenses, onDone }: Props & { onDone: () => void }) {
  const t = useTranslations('expenses');
  const tc = useTranslations('common');
  const { onSubmit, pending, formError, fieldError } = useActionForm(addReimbursementAction, onDone);

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <input type="hidden" name="candidateId" value={candidateId} />
      <FormError message={formError} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('fields.date')} htmlFor="reimbursement-date" error={fieldError('date')}>
          <Input id="reimbursement-date" name="date" type="date" required defaultValue={today} />
        </Field>
        <Field label={t('fields.payer')} htmlFor="reimbursement-payer" error={fieldError('payer')}>
          <Select id="reimbursement-payer" name="payer" defaultValue="worker">
            {REIMBURSEMENT_PAYERS.map((p) => (
              <option key={p} value={p}>
                {t(`payers.${p}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.amount')} htmlFor="reimbursement-amount" error={fieldError('amount')}>
          <MoneyInput
            id="reimbursement-amount"
            name="amount"
            currencyName="currency"
            required
            invalid={Boolean(fieldError('amount'))}
          />
        </Field>
        <Field label={t('fields.expense')} htmlFor="reimbursement-expense" error={fieldError('expenseId')}>
          <Select id="reimbursement-expense" name="expenseId" defaultValue="">
            <option value="">{t('noExpense')}</option>
            {expenses.map((e) => (
              <option key={e.id} value={e.id}>
                {e.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.notes')} htmlFor="reimbursement-notes" className="sm:col-span-2">
          <Textarea id="reimbursement-notes" name="notes" rows={2} />
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {tc('actions.cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {tc('actions.save')}
        </Button>
      </div>
    </form>
  );
}

export function ReimbursementFormButton(props: Props) {
  const t = useTranslations('expenses.reimbursements');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden />
        {t('add')}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('add')}>
        <ReimbursementForm {...props} onDone={() => setOpen(false)} />
      </Dialog>
    </>
  );
}
