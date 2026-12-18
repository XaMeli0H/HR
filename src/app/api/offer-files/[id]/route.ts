import { getOffer } from '@/features/employers/crm';
import { fileResponse, notFoundResponse } from '@/lib/fileResponse';
import { sessionRoom } from '@/lib/room';
import { storage } from '@/lib/storage';

/* Downloads the file of a commercial offer. Outside the proxy: checks the session itself. */
export async function GET(_request: Request, { params }: RouteContext<'/api/offer-files/[id]'>) {
  const session = await sessionRoom();
  if (!session) return new Response('Unauthorized', { status: 401 });
  const raw = (await params).id;
  const id = /^\d{1,15}$/.test(raw) ? Number(raw) : 0;
  const offer = id > 0 ? await getOffer(session.db, id) : null;
  if (!offer?.storedPath || !offer.fileName || !offer.mimeType) return notFoundResponse();
  let bytes: Buffer;
  try {
    bytes = await storage.read(offer.storedPath);
  } catch (error) {
    console.error('employers: offer file is unreadable', id, error);
    return notFoundResponse();
  }
  return fileResponse(bytes, offer.fileName, offer.mimeType);
}
