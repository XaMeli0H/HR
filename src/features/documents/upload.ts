import type { ActionResult } from '@/lib/action';
import { FILE_TOO_LARGE_ERROR as TOO_LARGE, MAX_UPLOAD_BYTES } from './files';

/**
 * Client side of the upload: posts the form to `/api/files` and returns its
 * `ActionResult`, so `useActionForm` shows the errors like a server action's.
 */
export async function uploadDocument(form: FormData): Promise<ActionResult<{ id: number }>> {
  const file = form.get('file');
  // Saves sending a file the server will refuse anyway; the server checks again.
  if (file instanceof File && file.size > MAX_UPLOAD_BYTES) {
    return { ok: false, error: TOO_LARGE, fieldErrors: { file: TOO_LARGE } };
  }
  try {
    const response = await fetch('/api/files', { method: 'POST', body: form });
    // The hosting may refuse a large body itself, with a page instead of our JSON.
    if (response.status === 413) return { ok: false, error: TOO_LARGE, fieldErrors: { file: TOO_LARGE } };
    return (await response.json()) as ActionResult<{ id: number }>;
  } catch {
    return { ok: false, error: 'common.errors.unknown' };
  }
}
