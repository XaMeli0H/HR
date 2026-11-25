/**
 * Which files may be uploaded. Client-safe (no Node imports): the upload form
 * uses the same limits for its `accept` list and its size pre-check.
 */

/** 20 MB. */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

/** Allowed extensions and the MIME type served for each; the browser's `file.type` is never trusted. */
export const ALLOWED_FILE_TYPES: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  odt: 'application/vnd.oasis.opendocument.text',
  txt: 'text/plain',
};

/** For `<input type="file" accept>`. */
export const ACCEPT_ATTRIBUTE = Object.keys(ALLOWED_FILE_TYPES)
  .map((ext) => `.${ext}`)
  .join(',');

/** MIME type for an allowed file name, or null when its extension is not allowed. */
export function mimeTypeFor(fileName: string): string | null {
  const dot = fileName.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = fileName.slice(dot + 1).toLowerCase();
  return Object.hasOwn(ALLOWED_FILE_TYPES, ext) ? ALLOWED_FILE_TYPES[ext] : null;
}

const MAX_NAME_LENGTH = 200;
// C0/C1 control characters, and bidi controls that can disguise an extension (`‮fdp.exe`).
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g;

/**
 * Display name of an uploaded file: last path segment only, without control
 * characters, at most 200 characters (the extension is kept when cutting).
 */
export function sanitizeFileName(raw: string): string {
  const base = raw.split(/[/\\]/).pop() ?? '';
  const clean = base.replace(UNSAFE_CHARS, '').trim();
  if (!clean) return 'file';
  const chars = Array.from(clean);
  if (chars.length <= MAX_NAME_LENGTH) return clean;
  const dot = clean.lastIndexOf('.');
  const ext = dot > 0 ? Array.from(clean.slice(dot)) : [];
  const keepExt = ext.length < 20 ? ext : [];
  return chars.slice(0, MAX_NAME_LENGTH - keepExt.length).join('') + keepExt.join('');
}
