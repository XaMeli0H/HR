import { db } from '@/db';
import { MAX_UPLOAD_BYTES } from '@/features/documents/files';
import { uploadDocumentSchema } from '@/features/documents/schema';
import { addDocument } from '@/features/documents/service';
import { failure, parseInput, type ActionResult } from '@/lib/action';
import { getCurrentUser } from '@/lib/auth';

/** Room for multipart boundaries, part headers and the other form fields. */
const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

function reply(result: ActionResult<{ id: number }>, status = 200) {
  return Response.json(result, { status, headers: { 'Cache-Control': 'no-store' } });
}

/** Same-origin check, as Next.js does for server actions (CSRF). */
function isCrossSite(request: Request): boolean {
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
 * action: the 20 MB limit applies here only, and the body is refused from its
 * Content-Length before it is read. Answers with an `ActionResult` so the form
 * shows errors like any other.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return reply({ ok: false, error: 'common.errors.unauthorized' }, 401);
  if (isCrossSite(request)) return reply({ ok: false, error: 'common.errors.unauthorized' }, 403);

  const length = Number(request.headers.get('content-length'));
  if (!request.headers.has('content-length') || !Number.isSafeInteger(length) || length < 0) {
    return reply({ ok: false, error: 'common.errors.invalid' }, 411);
  }
  if (length > MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES) {
    const error = 'documents.errors.fileTooLarge';
    return reply({ ok: false, error, fieldErrors: { file: error } }, 413);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return reply({ ok: false, error: 'common.errors.invalid' }, 400);
  }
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
    return reply(failure(error), 400);
  }
}
