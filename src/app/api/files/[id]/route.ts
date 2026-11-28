import { getDocument } from '@/features/documents/service';
import { sessionRoom } from '@/lib/room';
import { storage } from '@/lib/storage';

/**
 * Serves a stored document of the current room to a signed-in user. Not under the `(app)` layout
 * and excluded from the proxy, so it checks the session itself.
 */
export async function GET(_request: Request, { params }: RouteContext<'/api/files/[id]'>) {
  const session = await sessionRoom();
  if (!session) return new Response('Unauthorized', { status: 401 });
  const { db } = session;

  const raw = (await params).id;
  const id = /^\d{1,15}$/.test(raw) ? Number(raw) : 0;
  const doc = id > 0 ? await getDocument(db, id) : null;
  if (!doc) return notFound();

  let bytes: Buffer;
  try {
    bytes = await storage.read(doc.storedPath);
  } catch (error) {
    console.error('documents: stored file is unreadable', doc.id, error);
    return notFound();
  }

  const headers: Record<string, string> = {
    'Content-Type': doc.mimeType,
    'Content-Length': String(bytes.byteLength),
    'Content-Disposition': contentDisposition(doc.fileName, isInline(doc.mimeType)),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  };
  // Even if a stored file were ever rendered as a page, it gets no scripts and no origin.
  // Not for PDF: built-in PDF viewers do not run in a sandboxed document (blank tab); the
  // fixed MIME type from the upload allow-list plus nosniff already keep it a PDF.
  if (doc.mimeType !== PDF_MIME_TYPE) headers['Content-Security-Policy'] = 'sandbox';
  return new Response(new Uint8Array(bytes), { headers });
}

const PDF_MIME_TYPE = 'application/pdf';

function notFound() {
  return new Response('Not found', { status: 404 });
}

/**
 * Types the browser may open in place. An explicit list, so a type added to the
 * upload allow-list later (an SVG, say) downloads instead of rendering inline.
 * HEIC stays an attachment: most browsers cannot show it.
 */
const INLINE_MIME_TYPES: ReadonlySet<string> = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);

function isInline(mimeType: string): boolean {
  return INLINE_MIME_TYPES.has(mimeType);
}

/** RFC 6266 header with an ASCII fallback and an RFC 5987 `filename*` that keeps any Unicode name. */
function contentDisposition(fileName: string, inline: boolean): string {
  const fallback = fileName.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${inline ? 'inline' : 'attachment'}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
