import { FILE_TOO_LARGE_ERROR, MAX_UPLOAD_BYTES } from '@/features/documents/files';
import { attachLeaseFile, getLeaseFile } from '@/features/housing/leases';
import { AppError, failure, ROOM_SWITCHED, sameRoom, type ActionResult } from '@/lib/action';
import { fileResponse, isCrossSite, notFoundResponse } from '@/lib/fileResponse';
import { sessionRoom } from '@/lib/room';
import { storage } from '@/lib/storage';

/*
 * The scanned contract of a lease: GET downloads it, POST (multipart, field `file`) puts a new
 * one in place of the old. Outside the proxy and the `(app)` layout: checks the session itself.
 */

const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

function leaseId(raw: string): number {
  return /^\d{1,15}$/.test(raw) ? Number(raw) : 0;
}

function reply(result: ActionResult<null>, status = 200) {
  return Response.json(result, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function GET(_request: Request, { params }: RouteContext<'/api/housing/leases/[id]/file'>) {
  const session = await sessionRoom();
  if (!session) return new Response('Unauthorized', { status: 401 });
  const id = leaseId((await params).id);
  const file = id > 0 ? await getLeaseFile(session.db, id) : null;
  if (!file) return notFoundResponse();
  let bytes: Buffer;
  try {
    bytes = await storage.read(file.storedPath);
  } catch (error) {
    console.error('housing: lease file is unreadable', id, error);
    return notFoundResponse();
  }
  return fileResponse(bytes, file.fileName, file.mimeType);
}

export async function POST(request: Request, { params }: RouteContext<'/api/housing/leases/[id]/file'>) {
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
  const id = leaseId((await params).id);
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
    await attachLeaseFile(session.db, id, { fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }, session.user.id);
    return reply({ ok: true, data: null });
  } catch (error) {
    return reply(failure(error), error instanceof AppError ? 400 : 500);
  }
}
