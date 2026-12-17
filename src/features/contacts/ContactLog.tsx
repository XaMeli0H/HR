'use client';

import { Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, ConfirmButton, Field, FormError, Input, Select, Textarea, useActionForm } from '@/components/ui';
import { CONTACT_CHANNELS, type ContactChannel } from '@/db/enums';
import { formatDate } from '@/lib/dates';
import { addContactAction, deleteContactAction } from './actions';

export type ContactRow = {
  id: number;
  contactedOn: string;
  channel: ContactChannel;
  result: string;
  nextContactOn: string | null;
  userName: string | null;
};

type Props = { candidateId: number; today: string; contacts: ContactRow[] };

function NextDate({ date, today }: { date: string; today: string }) {
  const t = useTranslations('contacts');
  const overdue = date < today;
  return (
    <span className={overdue ? 'text-danger font-medium' : undefined}>
      {formatDate(date)}
      {overdue && ` (${t('overdue')})`}
    </span>
  );
}

function ContactForm({ candidateId, today }: { candidateId: number; today: string }) {
  // Remounted after a save, which clears the typed result.
  const [version, setVersion] = useState(0);
  return <ContactFormBody key={version} candidateId={candidateId} today={today} onSaved={() => setVersion((v) => v + 1)} />;
}

function ContactFormBody({ candidateId, today, onSaved }: { candidateId: number; today: string; onSaved: () => void }) {
  const t = useTranslations('contacts');
  const { onSubmit, pending, formError, fieldError } = useActionForm(addContactAction, onSaved);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <input type="hidden" name="candidateId" value={candidateId} />
      <FormError message={formError} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('fields.contactedOn')} htmlFor="contact-date" error={fieldError('contactedOn')}>
          <Input id="contact-date" name="contactedOn" type="date" required max={today} defaultValue={today} />
        </Field>
        <Field label={t('fields.channel')} htmlFor="contact-channel" error={fieldError('channel')}>
          <Select id="contact-channel" name="channel" defaultValue="call">
            {CONTACT_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {t(`channels.${c}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.nextContactOn')} htmlFor="contact-next" error={fieldError('nextContactOn')}>
          <Input id="contact-next" name="nextContactOn" type="date" min={today} />
        </Field>
        <Field label={t('fields.result')} htmlFor="contact-result" error={fieldError('result')} className="sm:col-span-3">
          <Textarea id="contact-result" name="result" rows={2} required maxLength={2000} />
        </Field>
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {t('add')}
        </Button>
      </div>
    </form>
  );
}

/** Contact log of a candidate: summary of the last contact, the form and the full list. */
export function ContactLog({ candidateId, today, contacts }: Props) {
  const t = useTranslations('contacts');
  const tAll = useTranslations();
  const [error, setError] = useState<string>();
  const last = contacts[0];
  // The next contact planned by the latest entry.
  const next = last?.nextContactOn ?? null;

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted">{t('last')}</dt>
        <dd className="break-words">
          {last ? `${formatDate(last.contactedOn)} · ${t(`channels.${last.channel}`)} · ${last.result}` : t('none')}
        </dd>
        <dt className="text-muted">{t('next')}</dt>
        <dd>{next ? <NextDate date={next} today={today} /> : '—'}</dd>
      </dl>
      <ContactForm candidateId={candidateId} today={today} />
      {error && <p className="text-danger text-sm">{error}</p>}
      {contacts.length > 0 && (
        <ul className="divide-border border-border divide-y border-t text-sm">
          {contacts.map((c) => (
            <li key={c.id} className="flex items-start justify-between gap-3 py-2">
              <div className="min-w-0">
                <div className="text-muted">
                  {formatDate(c.contactedOn)} · {t(`channels.${c.channel}`)}
                  {c.userName && ` · ${c.userName}`}
                  {c.nextContactOn && (
                    <>
                      {' · '}
                      {t('next')}: <NextDate date={c.nextContactOn} today={today} />
                    </>
                  )}
                </div>
                <p className="break-words whitespace-pre-wrap">{c.result}</p>
              </div>
              <ConfirmButton
                variant="ghost"
                size="sm"
                message={t('deleteConfirm')}
                onConfirm={async () => {
                  const result = await deleteContactAction({ id: c.id });
                  setError(result.ok ? undefined : tAll(result.error));
                }}
              >
                <Trash2 className="size-4" aria-hidden />
                <span className="sr-only">{t('delete')}</span>
              </ConfirmButton>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
