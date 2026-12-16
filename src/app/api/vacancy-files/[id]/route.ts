import { getVacancyFile } from '@/features/vacancies/pipeline';
import { fileResponse, notFoundResponse } from '@/lib/fileResponse';
import { sessionRoom } from '@/lib/room';
import { storage } from '@/lib/storage';

/* Downloads a file attached to a vacancy. Outside the proxy: checks the session itself. */
export async function GET(_request: Request, { params }: RouteContext<'/api/vacancy-files/[id]'>) {
  const session = await sessionRoom();
  if (!session) return new Response('Unauthorized', { status: 401 });
  const raw = (await params).id;
  const id = /^\d{1,15}$/.test(raw) ? Number(raw) : 0;
  const file = id > 0 ? await getVacancyFile(session.db, id) : null;
  if (!file) return notFoundResponse();
  let bytes: Buffer;
  try {
    bytes = await storage.read(file.storedPath);
  } catch (error) {
    console.error('vacancies: file is unreadable', id, error);
    return notFoundResponse();
  }
  return fileResponse(bytes, file.fileName, file.mimeType);
}
