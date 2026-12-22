'use client';

import { RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge, Button, Dialog, Field, FormError, Input, Select, Textarea, useActionForm } from '@/components/ui';
import { EMPLOYER_REFUSAL_REASONS, EMPLOYER_STATUSES, type EmployerStatus } from '@/db/enums';
import { changeEmployerStatusAction } from './crmActions';

const TONES = {
  new: 'accent',
  first_contact: 'accent',
  offer_sent: 'warning',
  awaiting: 'warning',
  interested: 'success',
  callback: 'warning',
  prospect: 'neutral',
  refused: 'danger',
  client: 'success',
  paused: 'neutral',
} as const;

export function EmployerStatusBadge({ status }: { status: EmployerStatus }) {
  const t = useTranslations('employers.statuses');
  return <Badge tone={TONES[status]}>{t(status)}</Badge>;
}

type Props = { employerId: number; status: EmployerStatus; today: string };

/** Button + dialog to move the employer to another status; the change goes to the history. */
export function ChangeStatusButton({ employerId, status, today }: Props) {
  const t = useTranslations('employers');
  const tc = useTranslations('common.actions');
  const [open, setOpen] = useState(false);
  const [next, setNext] = useState<EmployerStatus>(status);
  const { onSubmit, pending, formError, fieldError } = useActionForm(changeEmployerStatusAction, () => setOpen(false));
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <RefreshCw className="size-4" aria-hidden />
        {t('status.change')}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('status.change')}>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <input type="hidden" name="employerId" value={employerId} />
          <FormError message={formError} />
          <Field label={t('fields.status')} htmlFor="status-value" error={fieldError('status')}>
            <Select
              id="status-value"
              name="status"
              value={next}
              onChange={(e) => setNext(e.target.value as EmployerStatus)}
            >
              {EMPLOYER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`statuses.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
          {next !== 'refused' && next !== 'paused' && (
            <Field
              label={t('fields.nextContactOn')}
              htmlFor="status-next"
              error={fieldError('nextContactOn')}
              hint={next === 'callback' ? t('status.callbackHint') : undefined}
            >
              <Input id="status-next" name="nextContactOn" type="date" min={today} required={next === 'callback'} />
            </Field>
          )}
          {next !== 'refused' && next !== 'paused' && (
            <Field label={t('fields.nextContactTime')} htmlFor="status-next-time" error={fieldError('nextContactTime')}>
              <Input id="status-next-time" name="nextContactTime" type="time" />
            </Field>
          )}
          {next === 'refused' && (
            <>
              <Field label={t('fields.refusalReason')} htmlFor="status-reason" error={fieldError('refusalReason')}>
                <Select id="status-reason" name="refusalReason" required defaultValue="">
                  <option value="" disabled>
                    {t('status.chooseReason')}
                  </option>
                  {EMPLOYER_REFUSAL_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {t(`refusalReasons.${r}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('fields.refusalComment')} htmlFor="status-refusal-comment" error={fieldError('refusalComment')}>
                <Textarea id="status-refusal-comment" name="refusalComment" rows={2} maxLength={2000} />
              </Field>
            </>
          )}
          <Field label={t('status.comment')} htmlFor="status-comment" error={fieldError('comment')}>
            <Textarea id="status-comment" name="comment" rows={2} maxLength={2000} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={pending}>
              {tc('save')}
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
