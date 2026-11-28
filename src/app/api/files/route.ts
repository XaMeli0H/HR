import { FILE_TOO_LARGE_ERROR, MAX_UPLOAD_BYTES } from '@/features/documents/files';
import { uploadDocumentSchema } from '@/features/documents/schema';
import { addDocument } from '@/features/documents/service';
import { AppError, failure, parseInput, ROOM_SWITCHED, sameRoom, type ActionResult } from '@/lib/action';
import { sessionRoom } from '@/lib/room';

/** Room for multipart boundaries, part headers and the other form fields. */
const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

function reply(result: ActionResult<{ id: number }>, status = 200) {
  return Response.json(result, { status, headers: { 'Cache-Control': 'no-store' } });
}

/**
 * CSRF guard. Browsers that send `Sec-Fetch-Site` must report a same-origin
 * request (`none` is a user-initiated one); `Origin`, when present, must match
 * the host, as Next.js checks for server actions.
 */
function isCrossSite(request: Request): boolean {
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

/**
 * Document upload (multipart form). A route handler rather than a server
 * action: the upload size limit applies here only, and the body is refused from its
 * Content-Length before it is read. Answers with an `ActionResult` so the form
 * shows errors like any other.
 */
export async function POST(request: Request) {
  const session = await sessionRoom();
  if (!session) return reply({ ok: false, error: 'common.errors.unauthorized' }, 401);
  const { user, db } = session;
  if (isCrossSite(request)) return reply({ ok: false, error: 'common.errors.unauthorized' }, 403);

  const length = Number(request.headers.get('content-length'));
  if (!request.headers.has('content-length') || !Number.isSafeInteger(length) || length < 0) {
    return reply({ ok: false, error: 'common.errors.invalid' }, 411);
  }
  if (length > MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES) {
    const error = FILE_TOO_LARGE_ERROR;
    return reply({ ok: false, error, fieldErrors: { file: error } }, 413);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return reply({ ok: false, error: 'common.errors.invalid' }, 400);
  }
  if (!sameRoom(form, session.room.id)) return reply({ ok: false, error: ROOM_SWITCHED }, 409);
  const parsed = parseInput(uploadDocumentSchema, form);
  if (!parsed.ok) return reply(parsed, 400);

  const { file, ...fields } = parsed.data;
  try {
    const doc = await addDocument(
      db,
      { ...fields, fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) },
      user.id,
    );
    return reply({ ok: true, data: { id: doc.id } });
  } catch (error) {
    // `failure` turns an AppError into its key and logs anything else as `common.errors.unknown`.
    return reply(failure(error), error instanceof AppError ? 400 : 500);
  }
}
