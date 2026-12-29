import { after } from 'next/server';
import { db as appDb } from '@/db';
import { searchAi } from '@/features/search/ai';
import { cleanupIfDue } from '@/features/search/cleanup';
import { assertSearchEnabled } from '@/features/search/guard';
import { runPortion, type PortionReport } from '@/features/search/portion';
import { AppError, failure, ROOM_SWITCHED, sameRoom, type ActionResult } from '@/lib/action';
import { isCrossSite } from '@/lib/fileResponse';
import { sessionRoom } from '@/lib/room';

/** Seconds. The calls a portion starts last, at about PORTION_MS, may take AI_TIMEOUT_MS more. */
export const maxDuration = 300;

function reply(result: ActionResult<PortionReport>, status = 200) {
  return Response.json(result, { status, headers: { 'Cache-Control': 'no-store' } });
}

/**
 * Moves the search queue of the room on by one portion; the open page asks for the next one
 * while something waits. A route handler rather than a server action: a page sends its actions
 * one by one, so its buttons would wait for the whole portion. The body is a form, as in uploads.
 */
export async function POST(request: Request) {
  const session = await sessionRoom();
  if (!session) return reply({ ok: false, error: 'common.errors.unauthorized' }, 401);
  const { db, room } = session;
  if (isCrossSite(request)) return reply({ ok: false, error: 'common.errors.unauthorized' }, 403);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return reply({ ok: false, error: 'common.errors.invalid' }, 400);
  }
  if (!sameRoom(form, room.id)) return reply({ ok: false, error: ROOM_SWITCHED }, 409);

  let report: PortionReport;
  try {
    await assertSearchEnabled(db);
    report = await runPortion(db, searchAi(), Date.now);
  } catch (error) {
    // `failure` turns an AppError into its key and logs anything else as `common.errors.unknown`.
    return reply(failure(error), error instanceof AppError ? 400 : 500);
  }

  try {
    // Sweeps out what is past its time in all rooms; it decides itself whether it is due.
    after(() => cleanupIfDue(appDb, Date.now()));
  } catch (error) {
    // The portion is done and paid for: its report goes out all the same.
    console.error('search: could not arrange the cleanup', error);
  }
  return reply({ ok: true, data: report });
}
