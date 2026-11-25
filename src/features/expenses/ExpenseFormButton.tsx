'use client';

import { Pencil, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  Button,
  Dialog,
  Field,
  FormError,
  Input,
  MoneyInput,
  Select,
  Textarea,
  useActionForm,
} from '@/components/ui';
import { EXPENSE_CATEGORIES, REIMBURSABLE_BY } from '@/db/enums';
import { STAGES } from '@/lib/stages';
import { addExpenseAction, updateExpenseAction } from './actions';
import type { Expense } from './service';

type Props = {
  candidateId: number;
  /** Today's date for the date field of a new expense. */
  today: string;
  /** The candidate's current stage, the default for a new expense. */
  defaultStage: Expense['stage'];
  /** Present when editing. */
  expense?: Expense;
};

function ExpenseForm({ candidateId, today, defaultStage, expense, onDone }: Props & { onDone: () => void }) {
  const t = useTranslations('expenses');
  const tc = useTranslations('common');
  const ts = useTranslations('stages');
  const { onSubmit, pending, formError, fieldError } = useActionForm(
    expense ? updateExpenseAction : addExpenseAction,
    onDone,
  );
  const error = (name: string) => fieldError(name);

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <input type="hidden" name="candidateId" value={candidateId} />
      {expense && <input type="hidden" name="id" value={expense.id} />}
      <FormError message={formError} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('fields.date')} htmlFor="expense-date" error={error('date')}>
          <Input id="expense-date" name="date" type="date" required defaultValue={expense?.date ?? today} />
        </Field>
        <Field label={t('fields.category')} htmlFor="expense-category" error={error('category')}>
          <Select id="expense-category" name="category" defaultValue={expense?.category ?? 'flight'}>
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(`categories.${c}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.amount')} htmlFor="expense-amount" error={error('amount')}>
          <MoneyInput
            id="expense-amount"
            name="amount"
            currencyName="currency"
            required
            defaultMinor={expense?.amountMinor}
            defaultCurrency={expense?.currency}
            invalid={Boolean(error('amount'))}
          />
        </Field>
        <Field label={t('fields.stage')} htmlFor="expense-stage" error={error('stage')}>
          <Select id="expense-stage" name="stage" defaultValue={(expense ? expense.stage : defaultStage) ?? ''}>
            <option value="">{t('noStage')}</option>
            {STAGES.map((s) => (
              <option key={s} value={s}>
                {ts(s)}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={t('fields.reimbursableBy')}
          htmlFor="expense-reimbursableBy"
          error={error('reimbursableBy')}
          className="sm:col-span-2"
        >
          <Select id="expense-reimbursableBy" name="reimbursableBy" defaultValue={expense?.reimbursableBy ?? 'none'}>
            {REIMBURSABLE_BY.map((r) => (
              <option key={r} value={r}>
                {t(`reimbursableBy.${r}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.description')} htmlFor="expense-description" className="sm:col-span-2">
          <Textarea id="expense-description" name="description" rows={2} defaultValue={expense?.description ?? ''} />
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

/** Button with a dialog to add an expense, or to edit one when `expense` is given. */
export function ExpenseFormButton(props: Props) {
  const t = useTranslations('expenses');
  const [open, setOpen] = useState(false);
  const title = props.expense ? t('edit') : t('add');
  return (
    <>
      {props.expense ? (
        <Button size="sm" variant="ghost" onClick={() => setOpen(true)} aria-label={title}>
          <Pencil className="size-4" aria-hidden />
        </Button>
      ) : (
        <Button size="sm" onClick={() => setOpen(true)}>
          <Plus className="size-4" aria-hidden />
          {title}
        </Button>
      )}
      <Dialog open={open} onClose={() => setOpen(false)} title={title}>
        <ExpenseForm {...props} onDone={() => setOpen(false)} />
      </Dialog>
    </>
  );
}
