'use client';

import { Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Dialog, Field, FormError, Input, Select, Textarea, useActionForm } from '@/components/ui';
import { DOCUMENT_TYPES } from '@/db/enums';
import { ACCEPT_ATTRIBUTE, MAX_UPLOAD_MB } from './files';
import { uploadDocument } from './upload';

function DocumentForm({ candidateId, onDone }: { candidateId: number; onDone: () => void }) {
  const t = useTranslations('documents');
  const tc = useTranslations('common');
  const router = useRouter();
  const { onSubmit, pending, formError, fieldError } = useActionForm(uploadDocument, () => {
    onDone();
    // A route handler, unlike a server action, does not refresh the page by itself.
    router.refresh();
  });

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <input type="hidden" name="candidateId" value={candidateId} />
      <FormError message={formError} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={t('fields.file')}
          htmlFor="document-file"
          error={fieldError('file')}
          hint={t('fileHint', { max: MAX_UPLOAD_MB })}
          className="sm:col-span-2"
        >
          <Input
            id="document-file"
            name="file"
            type="file"
            required
            accept={ACCEPT_ATTRIBUTE}
            aria-invalid={Boolean(fieldError('file'))}
            className="h-auto py-1.5"
          />
        </Field>
        <Field label={t('fields.type')} htmlFor="document-type" error={fieldError('type')}>
          <Select id="document-type" name="type" defaultValue="passport">
            {DOCUMENT_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`types.${type}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.title')} htmlFor="document-title" error={fieldError('title')}>
          <Input id="document-title" name="title" maxLength={200} />
        </Field>
        <Field label={t('fields.issuedAt')} htmlFor="document-issuedAt" error={fieldError('issuedAt')}>
          <Input id="document-issuedAt" name="issuedAt" type="date" />
        </Field>
        <Field label={t('fields.expiresAt')} htmlFor="document-expiresAt" error={fieldError('expiresAt')}>
          <Input
            id="document-expiresAt"
            name="expiresAt"
            type="date"
            aria-invalid={Boolean(fieldError('expiresAt'))}
          />
        </Field>
        <Field label={t('fields.notes')} htmlFor="document-notes" error={fieldError('notes')} className="sm:col-span-2">
          <Textarea id="document-notes" name="notes" rows={2} maxLength={1000} />
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {tc('actions.cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? t('uploading') : t('upload')}
        </Button>
      </div>
    </form>
  );
}

/** Button with a dialog to upload a document for the candidate. */
export function DocumentFormButton({ candidateId }: { candidateId: number }) {
  const t = useTranslations('documents');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Upload className="size-4" aria-hidden />
        {t('add')}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('add')}>
        <DocumentForm candidateId={candidateId} onDone={() => setOpen(false)} />
      </Dialog>
    </>
  );
}
