'use client';

import { Download, FilePlus2, MessageSquareReply, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge, Button, ConfirmButton, Dialog, Field, FormError, Input, Select, Textarea, useActionForm } from '@/components/ui';
import { EMPLOYER_INTERESTS, OFFER_REACTIONS, type EmployerInterest, type OfferReaction } from '@/db/enums';
import { ACCEPT_ATTRIBUTE, FILE_TOO_LARGE_ERROR, MAX_UPLOAD_BYTES, MAX_UPLOAD_MB } from '@/features/documents/files';
import type { ActionResult } from '@/lib/action';
import { formatDate } from '@/lib/dates';
import { deleteOfferAction, updateOfferReactionAction } from './crmActions';

export type OfferRow = {
  id: number;
  title: string;
  direction: EmployerInterest | null;
  sentOn: string;
  reaction: OfferReaction;
  reactionComment: string | null;
  agreedTerms: string | null;
  fileName: string | null;
  userName: string | null;
};

const TONES = {
  none: 'neutral',
  considering: 'warning',
  interested: 'accent',
  negotiating: 'accent',
  accepted: 'success',
  declined: 'danger',
} as const;

function AddOfferButton({ employerId, today }: { employerId: number; today: string }) {
  const t = useTranslations('employers');
  const td = useTranslations('documents');
  const tc = useTranslations('common.actions');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const upload = async (form: FormData): Promise<ActionResult<null>> => {
    const file = form.get('file');
    if (file instanceof File && file.size > MAX_UPLOAD_BYTES) {
      return { ok: false, error: FILE_TOO_LARGE_ERROR, fieldErrors: { file: FILE_TOO_LARGE_ERROR } };
    }
    try {
      const response = await fetch(`/api/employers/${employerId}/offers`, { method: 'POST', body: form });
      if (response.status === 413) return { ok: false, error: FILE_TOO_LARGE_ERROR, fieldErrors: { file: FILE_TOO_LARGE_ERROR } };
      return (await response.json()) as ActionResult<null>;
    } catch {
      return { ok: false, error: 'common.errors.unknown' };
    }
  };
  const { onSubmit, pending, formError, fieldError } = useActionForm(upload, () => {
    setOpen(false);
    // A route handler, unlike a server action, does not refresh the page by itself.
    router.refresh();
  });
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <FilePlus2 className="size-4" aria-hidden />
        {t('offers.add')}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('offers.add')}>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <FormError message={formError} />
          <Field label={t('offers.fields.title')} htmlFor="offer-title" error={fieldError('title')}>
            <Input id="offer-title" name="title" required maxLength={300} placeholder={t('offers.titlePlaceholder')} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('offers.fields.sentOn')} htmlFor="offer-sent" error={fieldError('sentOn')}>
              <Input id="offer-sent" name="sentOn" type="date" required max={today} defaultValue={today} />
            </Field>
            <Field label={t('offers.fields.direction')} htmlFor="offer-direction" error={fieldError('direction')}>
              <Select id="offer-direction" name="direction" defaultValue="">
                <option value="">{t('notSet')}</option>
                {EMPLOYER_INTERESTS.map((d) => (
                  <option key={d} value={d}>
                    {t(`interests.${d}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field
            label={t('offers.fields.file')}
            htmlFor="offer-file"
            error={fieldError('file')}
            hint={td('fileHint', { max: MAX_UPLOAD_MB })}
          >
            <Input id="offer-file" name="file" type="file" accept={ACCEPT_ATTRIBUTE} />
          </Field>
          <Field label={t('offers.fields.comment')} htmlFor="offer-comment" error={fieldError('comment')}>
            <Textarea id="offer-comment" name="comment" rows={2} maxLength={2000} />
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

function ReactionButton({ offer }: { offer: OfferRow }) {
  const t = useTranslations('employers');
  const tc = useTranslations('common.actions');
  const [open, setOpen] = useState(false);
  const { onSubmit, pending, formError, fieldError } = useActionForm(updateOfferReactionAction, () => setOpen(false));
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <MessageSquareReply className="size-4" aria-hidden />
        {t('offers.editReaction')}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={offer.title}>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <input type="hidden" name="id" value={offer.id} />
          <FormError message={formError} />
          <Field label={t('offers.fields.reaction')} htmlFor="offer-reaction" error={fieldError('reaction')}>
            <Select id="offer-reaction" name="reaction" defaultValue={offer.reaction}>
              {OFFER_REACTIONS.map((r) => (
                <option key={r} value={r}>
                  {t(`offerReactions.${r}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('offers.fields.reactionComment')} htmlFor="offer-reaction-comment" error={fieldError('reactionComment')}>
            <Textarea
              id="offer-reaction-comment"
              name="reactionComment"
              rows={2}
              maxLength={2000}
              defaultValue={offer.reactionComment ?? ''}
            />
          </Field>
          <Field
            label={t('offers.fields.agreedTerms')}
            htmlFor="offer-terms"
            error={fieldError('agreedTerms')}
            hint={t('offers.agreedTermsHint')}
          >
            <Textarea id="offer-terms" name="agreedTerms" rows={4} maxLength={5000} defaultValue={offer.agreedTerms ?? ''} />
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

/** Commercial offers sent to the employer, newest first, with the client's reaction and agreed terms. */
export function EmployerOffers({
  employerId,
  today,
  offers,
  archived,
}: {
  employerId: number;
  today: string;
  offers: OfferRow[];
  archived: boolean;
}) {
  const t = useTranslations('employers');
  const tAll = useTranslations();
  const [error, setError] = useState<string>();
  return (
    <div className="flex flex-col gap-3">
      {!archived && (
        <div>
          <AddOfferButton employerId={employerId} today={today} />
        </div>
      )}
      {error && <p className="text-danger text-sm">{error}</p>}
      {offers.length === 0 ? (
        <p className="text-muted text-sm">{t('offers.empty')}</p>
      ) : (
        <ul className="divide-border border-border divide-y border-t text-sm">
          {offers.map((o) => (
            <li key={o.id} className="flex flex-col gap-1 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{o.title}</span>
                  <Badge tone={TONES[o.reaction]}>{t(`offerReactions.${o.reaction}`)}</Badge>
                </div>
                <div className="flex items-center gap-1">
                  {o.fileName && (
                    <a
                      href={`/api/offer-files/${o.id}`}
                      className="text-accent inline-flex items-center gap-1 px-2 hover:underline"
                      title={o.fileName}
                    >
                      <Download className="size-4" aria-hidden />
                      {t('offers.download')}
                    </a>
                  )}
                  <ReactionButton offer={o} />
                  <ConfirmButton
                    variant="ghost"
                    size="sm"
                    message={t('offers.deleteConfirm', { title: o.title })}
                    onConfirm={async () => {
                      const result = await deleteOfferAction({ id: o.id });
                      setError(result.ok ? undefined : tAll(result.error));
                    }}
                  >
                    <Trash2 className="size-4" aria-hidden />
                    <span className="sr-only">{t('offers.delete')}</span>
                  </ConfirmButton>
                </div>
              </div>
              <div className="text-muted">
                {t('offers.sentOn', { date: formatDate(o.sentOn) })}
                {o.direction && ` · ${t(`interests.${o.direction}`)}`}
                {o.userName && ` · ${o.userName}`}
              </div>
              {o.reactionComment && <p className="break-words whitespace-pre-wrap">{o.reactionComment}</p>}
              {o.agreedTerms && (
                <div className="bg-surface rounded-md border p-2">
                  <div className="text-muted text-xs">{t('offers.fields.agreedTerms')}</div>
                  <p className="break-words whitespace-pre-wrap">{o.agreedTerms}</p>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
