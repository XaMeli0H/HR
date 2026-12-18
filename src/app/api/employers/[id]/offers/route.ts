import { revalidatePath } from 'next/cache';
import { FILE_TOO_LARGE_ERROR, MAX_UPLOAD_BYTES } from '@/features/documents/files';
import { addOffer } from '@/features/employers/crm';
import { offerFieldsSchema } from '@/features/employers/schema';
import { AppError, failure, parseInput, ROOM_SWITCHED, sameRoom, type ActionResult } from '@/lib/action';
import { isCrossSite, notFoundResponse } from '@/lib/fileResponse';
import { sessionRoom } from '@/lib/room';

/*
 * POST (multipart: title, direction, sentOn, comment and an optional `file`) records a
 * commercial offer sent to an employer. Outside the proxy and the `(app)` layout: checks the
 * session itself.
 */

const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

function reply(result: ActionResult<null>, status = 200) {
  return Response.json(result, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request, { params }: RouteContext<'/api/employers/[id]/offers'>) {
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
  form.delete('file');
  const parsed = parseInput(offerFieldsSchema, form);
  if (!parsed.ok) return reply(parsed, 400);
  const upload = file instanceof File && !(file.name === '' && file.size === 0) ? file : null;
  try {
    await addOffer(
      session.db,
      { ...parsed.data, employerId: id },
      upload ? { fileName: upload.name, bytes: new Uint8Array(await upload.arrayBuffer()) } : null,
      session.user.id,
    );
    revalidatePath('/employers', 'layout');
    revalidatePath('/');
    revalidatePath('/reports');
    return reply({ ok: true, data: null });
  } catch (error) {
    return reply(failure(error), error instanceof AppError ? 400 : 500);
  }
}
