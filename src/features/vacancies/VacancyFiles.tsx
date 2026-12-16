'use client';

import { Download, FileText, Paperclip, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, ConfirmButton, Dialog, EmptyState, Field, FormError, Input, useActionForm } from '@/components/ui';
import { ACCEPT_ATTRIBUTE, FILE_TOO_LARGE_ERROR, MAX_UPLOAD_BYTES, MAX_UPLOAD_MB } from '@/features/documents/files';
import type { ActionResult } from '@/lib/action';
import { deleteVacancyFileAction } from './actions';

export type VacancyFileRow = { id: number; fileName: string; sizeBytes: number; uploadedAt: string };

function UploadButton({ vacancyId }: { vacancyId: number }) {
  const t = useTranslations('vacancies.files');
  const td = useTranslations('documents');
  const tc = useTranslations('common');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const upload = async (form: FormData): Promise<ActionResult<null>> => {
    const file = form.get('file');
    if (file instanceof File && file.size > MAX_UPLOAD_BYTES) {
      return { ok: false, error: FILE_TOO_LARGE_ERROR, fieldErrors: { file: FILE_TOO_LARGE_ERROR } };
    }
    try {
      const response = await fetch(`/api/vacancies/${vacancyId}/files`, { method: 'POST', body: form });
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
        <Paperclip className="size-4" aria-hidden />
        {t('add')}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('add')}>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <FormError message={formError} />
          <Field label={td('fields.file')} htmlFor="vacancy-file" error={fieldError('file')} hint={td('fileHint', { max: MAX_UPLOAD_MB })}>
            <Input id="vacancy-file" name="file" type="file" accept={ACCEPT_ATTRIBUTE} required />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {tc('actions.cancel')}
            </Button>
            <Button type="submit" disabled={pending}>
              {tc('actions.save')}
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

function RemoveFileButton({ file }: { file: VacancyFileRow }) {
  const t = useTranslations();
  const [error, setError] = useState<string>();
  async function remove() {
    const result = await deleteVacancyFileAction({ id: file.id });
    setError(result.ok ? undefined : t(result.error));
  }
  return (
    <>
      <ConfirmButton size="sm" variant="ghost" message={t('vacancies.files.removeConfirm', { name: file.fileName })} onConfirm={remove}>
        <Trash2 className="size-4" aria-hidden />
        <span className="sr-only">{t('vacancies.files.remove')}</span>
      </ConfirmButton>
      <FormError message={error} />
    </>
  );
}

function sizeLabel(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** The vacancy's description and other files from the client. */
export function VacancyFiles({ vacancyId, files }: { vacancyId: number; files: VacancyFileRow[] }) {
  const t = useTranslations('vacancies.files');
  return (
    <Card title={t('title')} actions={<UploadButton vacancyId={vacancyId} />}>
      {files.length === 0 ? (
        <EmptyState icon={<FileText className="size-8" aria-hidden />} title={t('empty')} />
      ) : (
        <ul className="divide-y text-sm">
          {files.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-2 py-2">
              <a href={`/api/vacancy-files/${f.id}`} className="hover:text-accent flex min-w-0 items-center gap-2">
                <Download className="size-4 shrink-0" aria-hidden />
                <span className="truncate">{f.fileName}</span>
              </a>
              <span className="text-muted flex shrink-0 items-center gap-2 whitespace-nowrap">
                {sizeLabel(f.sizeBytes)} · {f.uploadedAt}
                <RemoveFileButton file={f} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
