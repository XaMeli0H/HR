import { FILE_TOO_LARGE_ERROR, MAX_UPLOAD_BYTES } from '@/features/documents/files';
import { addVacancyFile } from '@/features/vacancies/pipeline';
import { AppError, failure, ROOM_SWITCHED, sameRoom, type ActionResult } from '@/lib/action';
import { isCrossSite, notFoundResponse } from '@/lib/fileResponse';
import { sessionRoom } from '@/lib/room';

/*
 * POST (multipart, field `file`) attaches a file to a vacancy: its description, the client's
 * request and the like. Outside the proxy and the `(app)` layout: checks the session itself.
 */

const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

function reply(result: ActionResult<null>, status = 200) {
  return Response.json(result, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request, { params }: RouteContext<'/api/vacancies/[id]/files'>) {
  const session = await sessionRoom();
  if (!session) return reply({ ok: false, error: 'common.errors.unauthorized' }, 401);
  if (isCrossSite(request)) return reply({ ok: false, error: 'common.errors.unauthorized' }, 403);
  const length = Number(request.headers.get('content-length'));
  if (!request.headers.has('content-length') || !Number.isSafeInteger(length) || length < 0) {
    return reply({ ok: false, error: 'common.errors.invalid' }, 411);
  }
  if (length > MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES) {
    return reply({ ok: false, error: FILE_TOO_LARGE_ERROR, fieldErrors: { file: FILE_TOO_LARGE_ERROR } }, 413);
  }
  const raw = (await params).id;
  const id = /^\d{1,15}$/.test(raw) ? Number(raw) : 0;
  if (id <= 0) return notFoundResponse();
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return reply({ ok: false, error: 'common.errors.invalid' }, 400);
  }
  if (!sameRoom(form, session.room.id)) return reply({ ok: false, error: ROOM_SWITCHED }, 409);
  const file = form.get('file');
  if (!(file instanceof File) || (file.name === '' && file.size === 0)) {
    return reply({ ok: false, error: 'documents.errors.fileRequired', fieldErrors: { file: 'documents.errors.fileRequired' } }, 400);
  }
  try {
    await addVacancyFile(session.db, id, { fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }, session.user.id);
    return reply({ ok: true, data: null });
  } catch (error) {
    return reply(failure(error), error instanceof AppError ? 400 : 500);
  }
}
