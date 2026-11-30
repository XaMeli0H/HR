/*
 * Shared by the routes that take or give back a stored file (candidate documents, lease
 * contracts): the CSRF check for uploads and the headers of a download.
 */

/**
 * CSRF guard. Browsers that send `Sec-Fetch-Site` must report a same-origin
 * request (`none` is a user-initiated one); `Origin`, when present, must match
 * the host, as Next.js checks for server actions.
 */
export function isCrossSite(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin' && site !== 'none') return true;
  const origin = request.headers.get('origin');
  if (!origin) return false;
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? new URL(request.url).host;
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

const PDF_MIME_TYPE = 'application/pdf';

/**
 * Types the browser may open in place. An explicit list, so a type added to the
 * upload allow-list later (an SVG, say) downloads instead of rendering inline.
 * HEIC stays an attachment: most browsers cannot show it.
 */
const INLINE_MIME_TYPES: ReadonlySet<string> = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);

/** RFC 6266 header with an ASCII fallback and an RFC 5987 `filename*` that keeps any Unicode name. */
export function contentDisposition(fileName: string, inline: boolean): string {
  const fallback = fileName.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${inline ? 'inline' : 'attachment'}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export function fileResponse(bytes: Buffer, fileName: string, mimeType: string): Response {
  const headers: Record<string, string> = {
    'Content-Type': mimeType,
    'Content-Length': String(bytes.byteLength),
    'Content-Disposition': contentDisposition(fileName, INLINE_MIME_TYPES.has(mimeType)),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  };
  // Even if a stored file were ever rendered as a page, it gets no scripts and no origin.
  // Not for PDF: built-in PDF viewers do not run in a sandboxed document (blank tab); the
  // fixed MIME type from the upload allow-list plus nosniff already keep it a PDF.
  if (mimeType !== PDF_MIME_TYPE) headers['Content-Security-Policy'] = 'sandbox';
  return new Response(new Uint8Array(bytes), { headers });
}

export function notFoundResponse(): Response {
  return new Response('Not found', { status: 404 });
}
