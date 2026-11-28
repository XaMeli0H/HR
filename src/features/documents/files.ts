/**
 * Which files may be uploaded. Client-safe (no Node imports): the upload form
 * uses the same limits for its `accept` list and its size pre-check.
 */

/**
 * Largest file, in MB: 20, or 4 when the build was given `NEXT_PUBLIC_HR_MAX_UPLOAD_MB=4`
 * (next.config.ts does that on Vercel, whose functions refuse a request body over 4.5 MB).
 * Only these two: each has its own error text.
 */
export function maxUploadMb(value: string | undefined): 4 | 20 {
  return value?.trim() === '4' ? 4 : 20;
}

// Written out in full: the bundler replaces exactly this expression in browser code.
export const MAX_UPLOAD_MB = maxUploadMb(process.env.NEXT_PUBLIC_HR_MAX_UPLOAD_MB);
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

/** Message key for a file over the limit; the reduced limit has its own text. */
export const FILE_TOO_LARGE_ERROR = MAX_UPLOAD_MB === 4 ? 'documents.errors.fileTooLargeHosted' : 'documents.errors.fileTooLarge';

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

/** Leading bytes (with their offset) a file must have to be stored under a type served inline. */
const SIGNATURES: Readonly<Record<string, ReadonlyArray<{ offset: number; bytes: readonly number[] }>>> = {
  // "%PDF-"
  'application/pdf': [{ offset: 0, bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] }],
  'image/jpeg': [{ offset: 0, bytes: [0xff, 0xd8, 0xff] }],
  'image/png': [{ offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] }],
  // "RIFF" …size… "WEBP"
  'image/webp': [
    { offset: 0, bytes: [0x52, 0x49, 0x46, 0x46] },
    { offset: 8, bytes: [0x57, 0x45, 0x42, 0x50] },
  ],
};

/**
 * True when the content fits the MIME type. Only the types the browser opens in
 * place are checked (a renamed HTML page must not be served inline as a PDF);
 * types served as attachments always pass.
 */
export function contentMatchesType(mimeType: string, bytes: Uint8Array): boolean {
  const parts = SIGNATURES[mimeType];
  if (!parts) return true;
  return parts.every(({ offset, bytes: expected }) => expected.every((b, i) => bytes[offset + i] === b));
}

const MAX_NAME_LENGTH = 200;

/**
 * Code point ranges removed from display names: C0/C1 control characters and
 * the bidi controls that can disguise an extension (U+202E before "fdp.exe"
 * displays as "exe.pdf"). Kept as numbers on purpose: this file must never
 * contain the raw invisible characters.
 */
export const UNSAFE_CODE_POINT_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x0000, 0x001f], // C0 controls
  [0x007f, 0x009f], // DEL and C1 controls
  [0x061c, 0x061c], // ARABIC LETTER MARK
  [0x200e, 0x200f], // LRM, RLM
  [0x202a, 0x202e], // LRE, RLE, PDF, LRO, RLO
  [0x2066, 0x2069], // LRI, RLI, FSI, PDI
];

function isUnsafe(char: string): boolean {
  const cp = char.codePointAt(0)!;
  return UNSAFE_CODE_POINT_RANGES.some(([from, to]) => cp >= from && cp <= to);
}

/**
 * Display name of an uploaded file: last path segment only, without control
 * characters, at most 200 characters (the extension is kept when cutting).
 */
export function sanitizeFileName(raw: string): string {
  const base = raw.split(/[/\\]/).pop() ?? '';
  const clean = Array.from(base)
    .filter((char) => !isUnsafe(char))
    .join('')
    .trim();
  if (!clean) return 'file';
  const chars = Array.from(clean);
  if (chars.length <= MAX_NAME_LENGTH) return clean;
  const dot = clean.lastIndexOf('.');
  const ext = dot > 0 ? Array.from(clean.slice(dot)) : [];
  const keepExt = ext.length < 20 ? ext : [];
  return chars.slice(0, MAX_NAME_LENGTH - keepExt.length).join('') + keepExt.join('');
}
