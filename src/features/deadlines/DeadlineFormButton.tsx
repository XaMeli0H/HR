'use client';

import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Dialog, Field, FormError, Input, SearchSelect, Select, Textarea, useActionForm } from '@/components/ui';
import { createDeadlineAction } from './actions';

type Props = {
  today: string;
  /** Fixed candidate (the card tab). */
  candidateId?: number;
  /** Candidates to choose from (the general list); omitted on the card tab. */
  candidates?: { id: number; name: string }[];
  users: { id: number; name: string }[];
};

function DeadlineForm({ today, candidateId, candidates, users, onDone }: Props & { onDone: () => void }) {
  const t = useTranslations('deadlines');
  const tc = useTranslations('common');
  const { onSubmit, pending, formError, fieldError } = useActionForm(createDeadlineAction, onDone);

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {candidateId !== undefined && <input type="hidden" name="candidateId" value={candidateId} />}
      <FormError message={formError} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('fields.title')} htmlFor="deadline-title" error={fieldError('title')} className="sm:col-span-2">
          <Input id="deadline-title" name="title" required maxLength={200} />
        </Field>
        <Field label={t('fields.dueDate')} htmlFor="deadline-date" error={fieldError('dueDate')}>
          <Input id="deadline-date" name="dueDate" type="date" required defaultValue={today} />
        </Field>
        <Field label={t('fields.dueTime')} htmlFor="deadline-time" error={fieldError('dueTime')}>
          <Input id="deadline-time" name="dueTime" type="time" />
        </Field>
        <Field label={t('fields.assignee')} htmlFor="deadline-assignee" error={fieldError('assignedUserId')}>
          <Select id="deadline-assignee" name="assignedUserId" defaultValue="">
            <option value="">{t('noAssignee')}</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        {candidates && (
          <Field
            label={t('fields.candidate')}
            htmlFor="deadline-candidate"
            error={fieldError('candidateId')}
            className="sm:col-span-2"
          >
            {/* Active candidates only; more than 200 get a search box instead of one huge list. */}
            <SearchSelect id="deadline-candidate" name="candidateId" options={candidates} emptyLabel={t('noCandidate')} />
          </Field>
        )}
        <Field label={t('fields.notes')} htmlFor="deadline-notes" className="sm:col-span-2">
          <Textarea id="deadline-notes" name="notes" rows={2} maxLength={1000} />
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

/** Button with a dialog to add a deadline. */
export function DeadlineFormButton(props: Props) {
  const t = useTranslations('deadlines');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden />
        {t('add')}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('add')}>
        <DeadlineForm {...props} onDone={() => setOpen(false)} />
      </Dialog>
    </>
  );
}
