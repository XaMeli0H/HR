import { after } from 'next/server';
import { db as appDb, type Db } from '@/db';
import { searchAi } from '@/features/search/ai';
import { cleanupIfDue } from '@/features/search/cleanup';
import { assertSearchEnabled } from '@/features/search/guard';
import { runPortion, type PortionReport } from '@/features/search/portion';
import { AppError, failure, ROOM_SWITCHED, sameRoom, type ActionResult } from '@/lib/action';
import { isCrossSite } from '@/lib/fileResponse';
import { forLog } from '@/lib/forLog';
import { sessionRoom } from '@/lib/room';

/** Seconds. The calls a portion starts last, at about PORTION_MS, may take AI_TIMEOUT_MS more. */
export const maxDuration = 300;

/**
 * Safari (every iPhone too) drops a request that brings no byte for 60 s, and a call to the model
 * may take longer. A portion not done by now is answered at once, and gets a space this often.
 */
const SIGN_OF_LIFE_MS = 10_000;

/** Safari holds back the start of an answer until it has 1024 bytes of it, so the first sign is that long. */
const FIRST_SIGN = ' '.repeat(1024);

/** `no-transform`: compression on the way would hoard the spaces, and none would reach the page. */
const HEADERS = { 'Cache-Control': 'no-store, no-transform' };

type Outcome = { result: ActionResult<PortionReport>; status: number };

function reply(result: ActionResult<PortionReport>, status: number) {
  return Response.json(result, { status, headers: HEADERS });
}

/** Never rejects for a failure of the portion: `failure` logs it here, once. */
async function portion(db: Db): Promise<Outcome> {
  try {
    await assertSearchEnabled(db);
    return { result: { ok: true, data: await runPortion(db, searchAi(), Date.now) }, status: 200 };
  } catch (error) {
    // `failure` turns an AppError into its key and logs anything else as `common.errors.unknown`.
    return { result: failure(error), status: error instanceof AppError ? 400 : 500 };
  }
}

/**
 * Sweeps out what is past its time in all rooms once the portion has succeeded; the cleanup
 * decides itself whether it is due. Arranged before the answer, so that the platform waits for
 * a portion that is paid for even when the page has been closed.
 */
function sweepAfter(running: Promise<Outcome>): void {
  try {
    after(async () => {
      if ((await running).result.ok) await cleanupIfDue(appDb, Date.now());
    });
  } catch (error) {
    // The portion goes on and its report goes out all the same.
    console.error('search: could not arrange the cleanup', forLog(error));
  }
}

/** The outcome, or null when it has not come in `ms`. */
async function within(running: Promise<Outcome>, ms: number): Promise<Outcome | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([running, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Spaces while the portion runs, then its JSON: a parser skips the spaces. The status has gone
 * with the first of them, so a late failure shows in the body alone, as `ok: false`.
 */
function keepAlive(running: Promise<Outcome>): Response {
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  // A closed page cancels the stream, and a write into it would throw.
  let closed = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (text: string) => controller.enqueue(encoder.encode(text));
      send(FIRST_SIGN);
      timer = setInterval(() => send(' '), SIGN_OF_LIFE_MS);
      void running.then(
        ({ result }) => {
          if (closed) return;
          clearInterval(timer);
          send(JSON.stringify(result));
          controller.close();
        },
        (error: unknown) => {
          clearInterval(timer);
          controller.error(error);
        },
      );
    },
    cancel() {
      closed = true;
      clearInterval(timer);
    },
  });
  return new Response(body, { headers: { ...HEADERS, 'Content-Type': 'application/json' } });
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

  const running = portion(db);
  const done = await within(running, SIGN_OF_LIFE_MS);
  // A failed portion that was quick leaves nothing to wait for and nothing to sweep.
  if (!done || done.result.ok) sweepAfter(running);
  // A page closed by now gets no stream: nobody would read or cancel it, and its timer would tick on.
  if (!done && request.signal.aborted) return new Response(null, { headers: HEADERS });
  return done ? reply(done.result, done.status) : keepAlive(running);
}
