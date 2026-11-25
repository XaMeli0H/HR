import { db } from '@/db';
import { getDocument } from '@/features/documents/service';
import { getCurrentUser } from '@/lib/auth';
import { storage } from '@/lib/storage';

/**
 * Serves a stored document to a signed-in user. Not under the `(app)` layout
 * and excluded from the proxy, so it checks the session itself.
 */
export async function GET(_request: Request, { params }: RouteContext<'/api/files/[id]'>) {
  if (!(await getCurrentUser())) return new Response('Unauthorized', { status: 401 });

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

  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': doc.mimeType,
      'Content-Length': String(bytes.byteLength),
      'Content-Disposition': contentDisposition(doc.fileName, isInline(doc.mimeType)),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}

function notFound() {
  return new Response('Not found', { status: 404 });
}

/** Only PDFs and raster images open in the browser; everything else downloads. */
function isInline(mimeType: string): boolean {
  return mimeType === 'application/pdf' || mimeType.startsWith('image/');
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
