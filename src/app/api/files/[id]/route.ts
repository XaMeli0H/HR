import { getDocument } from '@/features/documents/service';
import { fileResponse, notFoundResponse } from '@/lib/fileResponse';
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
  if (!doc) return notFoundResponse();

  let bytes: Buffer;
  try {
    bytes = await storage.read(doc.storedPath);
  } catch (error) {
    console.error('documents: stored file is unreadable', doc.id, error);
    return notFoundResponse();
  }
  return fileResponse(bytes, doc.fileName, doc.mimeType);
}
