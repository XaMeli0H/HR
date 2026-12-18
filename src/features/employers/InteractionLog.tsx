'use client';

import { Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, ConfirmButton, Field, FormError, Input, Select, Textarea, useActionForm } from '@/components/ui';
import {
  EMPLOYER_INTERESTS,
  MANUAL_INTERACTION_TYPES,
  type EmployerInteractionType,
  type EmployerInterest,
  type EmployerStatus,
} from '@/db/enums';
import { formatDate, nowTime } from '@/lib/dates';
import { addInteractionAction, deleteInteractionAction } from './crmActions';

export type InteractionRow = {
  id: number;
  /** Already formatted date and time of the contact. */
  when: string;
  type: EmployerInteractionType;
  direction: EmployerInterest | null;
  result: string;
  comment: string | null;
  nextContactOn: string | null;
  nextContactTime: string | null;
  userName: string | null;
};

type UserOption = { id: number; name: string };

type Props = {
  employerId: number;
  today: string;
  /** Current time `HH:mm` in the app time zone. */
  now: string;
  currentUserId: number;
  users: UserOption[];
  entries: InteractionRow[];
  archived: boolean;
};

function isManual(type: string): boolean {
  return (MANUAL_INTERACTION_TYPES as readonly string[]).includes(type);
}

function NextDate({ date, today }: { date: string; today: string }) {
  const t = useTranslations('employers.history');
  const overdue = date < today;
  return (
    <span className={overdue ? 'text-danger font-medium' : undefined}>
      {formatDate(date)}
      {overdue && ` (${t('overdue')})`}
    </span>
  );
}

function InteractionForm(props: Omit<Props, 'entries' | 'archived'>) {
  // Remounted after a save, which clears the typed values and puts the current time in.
  const [fresh, setFresh] = useState({ version: 0, now: props.now });
  return (
    <InteractionFormBody
      key={fresh.version}
      {...props}
      now={fresh.now}
      onSaved={() => setFresh((f) => ({ version: f.version + 1, now: nowTime() }))}
    />
  );
}

function InteractionFormBody({
  employerId,
  today,
  now,
  currentUserId,
  users,
  onSaved,
}: Omit<Props, 'entries' | 'archived'> & { onSaved: () => void }) {
  const t = useTranslations('employers');
  const { onSubmit, pending, formError, fieldError } = useActionForm(addInteractionAction, onSaved);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <input type="hidden" name="employerId" value={employerId} />
      <FormError message={formError} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('history.fields.date')} htmlFor="int-date" error={fieldError('date')}>
          <Input id="int-date" name="date" type="date" required max={today} defaultValue={today} />
        </Field>
        <Field label={t('history.fields.time')} htmlFor="int-time" error={fieldError('time')}>
          <Input id="int-time" name="time" type="time" required defaultValue={now} />
        </Field>
        <Field label={t('history.fields.type')} htmlFor="int-type" error={fieldError('type')}>
          <Select id="int-type" name="type" defaultValue="call">
            {MANUAL_INTERACTION_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`interactionTypes.${type}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('history.fields.userId')} htmlFor="int-user" error={fieldError('userId')}>
          <Select id="int-user" name="userId" defaultValue={currentUserId}>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('history.fields.direction')} htmlFor="int-direction" error={fieldError('direction')}>
          <Select id="int-direction" name="direction" defaultValue="">
            <option value="">{t('notSet')}</option>
            {EMPLOYER_INTERESTS.map((d) => (
              <option key={d} value={d}>
                {t(`interests.${d}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.nextContactOn')} htmlFor="int-next" error={fieldError('nextContactOn')}>
          <Input id="int-next" name="nextContactOn" type="date" min={today} />
        </Field>
        <Field label={t('fields.nextContactTime')} htmlFor="int-next-time" error={fieldError('nextContactTime')}>
          <Input id="int-next-time" name="nextContactTime" type="time" />
        </Field>
        <Field label={t('history.fields.result')} htmlFor="int-result" error={fieldError('result')} className="sm:col-span-3">
          <Input id="int-result" name="result" required maxLength={2000} placeholder={t('history.resultPlaceholder')} />
        </Field>
        <Field label={t('history.fields.comment')} htmlFor="int-comment" error={fieldError('comment')} className="sm:col-span-3">
          <Textarea id="int-comment" name="comment" rows={2} maxLength={5000} />
        </Field>
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {t('history.add')}
        </Button>
      </div>
    </form>
  );
}

/** Chronological history of work with the employer: the form and the list, newest first. */
export function InteractionLog({ entries, archived, ...formProps }: Props) {
  const t = useTranslations('employers');
  const tAll = useTranslations();
  const [error, setError] = useState<string>();
  return (
    <div className="flex flex-col gap-4">
      {!archived && <InteractionForm {...formProps} />}
      {error && <p className="text-danger text-sm">{error}</p>}
      {entries.length === 0 ? (
        <p className="text-muted text-sm">{t('history.empty')}</p>
      ) : (
        <ul className="divide-border border-border divide-y border-t text-sm">
          {entries.map((e) => (
            <li key={e.id} className="flex items-start justify-between gap-3 py-2">
              <div className="min-w-0">
                <div className="text-muted">
                  {e.when} · <span className="text-fg font-medium">{t(`interactionTypes.${e.type}`)}</span>
                  {e.direction && ` · ${t(`interests.${e.direction}`)}`}
                  {e.userName && ` · ${e.userName}`}
                  {e.nextContactOn && (
                    <>
                      {' · '}
                      {t('history.next')}: <NextDate date={e.nextContactOn} today={formProps.today} />
                      {e.nextContactTime && ` ${e.nextContactTime}`}
                    </>
                  )}
                </div>
                <p className="break-words whitespace-pre-wrap">
                  {e.type === 'status' ? t('history.statusChanged', { status: t(`statuses.${e.result as EmployerStatus}`) }) : e.result}
                </p>
                {e.comment && <p className="text-muted break-words whitespace-pre-wrap">{e.comment}</p>}
              </div>
              {isManual(e.type) && (
                <ConfirmButton
                  variant="ghost"
                  size="sm"
                  message={t('history.deleteConfirm')}
                  onConfirm={async () => {
                    const result = await deleteInteractionAction({ id: e.id });
                    setError(result.ok ? undefined : tAll(result.error));
                  }}
                >
                  <Trash2 className="size-4" aria-hidden />
                  <span className="sr-only">{t('history.delete')}</span>
                </ConfirmButton>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
