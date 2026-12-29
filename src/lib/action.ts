import { unstable_rethrow } from 'next/navigation';
import type { z } from 'zod';
import type { Db } from '@/db';
import { getCurrentUser, type SessionUser } from './auth';
import { forLog } from './forLog';
import { sessionRoom } from './room';
import { ROOM_FIELD } from './room-field';

/**
 * Result of every server action. `error` and `fieldErrors` values are full
 * message keys (`namespace.key`), translated on the client.
 */
export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; fieldErrors?: Record<string, string> };

/** Expected domain failure thrown by services; `key` is a full message key. */
export class AppError extends Error {
  constructor(
    readonly key: string,
    readonly field?: string,
  ) {
    super(key);
    this.name = 'AppError';
  }
}

const MESSAGE_KEY = /^[a-z]+\.[\w.]+$/;

function fieldErrorsOf(error: z.ZodError): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = issue.path.join('.');
    if (field in fieldErrors) continue;
    fieldErrors[field] = MESSAGE_KEY.test(issue.message)
      ? issue.message
      : issue.code === 'too_small' && issue.origin === 'string' && issue.minimum === 1
        ? 'common.errors.required'
        : 'common.errors.invalid';
  }
  return fieldErrors;
}

/**
 * Validates action input (plain object or FormData). A zod message that is a
 * message key (`z.string().min(8, 'auth.errors.passwordTooShort')`) becomes the
 * field error; other issues map to `common.errors.required|invalid`.
 */
export function parseInput<S extends z.ZodType>(
  schema: S,
  raw: unknown,
): { ok: true; data: z.output<S> } | { ok: false; error: string; fieldErrors: Record<string, string> } {
  const parsed = schema.safeParse(raw instanceof FormData ? Object.fromEntries(raw) : raw);
  return parsed.success
    ? { ok: true, data: parsed.data }
    : { ok: false, error: 'common.errors.invalid', fieldErrors: fieldErrorsOf(parsed.error) };
}

/** Converts an error thrown inside an action into a failed result. */
export function failure(error: unknown): ActionResult<never> {
  unstable_rethrow(error);
  if (error instanceof AppError) {
    return {
      ok: false,
      error: error.key,
      ...(error.field ? { fieldErrors: { [error.field]: error.key } } : {}),
    };
  }
  console.error(forLog(error));
  return { ok: false, error: 'common.errors.unknown' };
}

/** The session entered another room after the page was shown (in another tab). */
export const ROOM_SWITCHED = 'rooms.errors.switched';

/**
 * False when the input names a room (the page's, sent by every form inside a room) other
 * than the session's. Input without the field is let through: those actions only touch
 * rows by id, which are "not found" in another room.
 */
export function sameRoom(raw: unknown, roomId: number): boolean {
  const asked =
    raw instanceof FormData
      ? raw.get(ROOM_FIELD)
      : raw && typeof raw === 'object' && ROOM_FIELD in raw
        ? (raw as Record<string, unknown>)[ROOM_FIELD]
        : null;
  if (asked === null || asked === undefined || asked === '') return true;
  return Number(asked) === roomId;
}

/**
 * Builds a server action for work inside a room: requires a signed-in user who is in a
 * room, validates the input (plain object or FormData) with `schema` and calls
 * `fn(input, user, db)`, where `db` is the database of that room.
 */
export function authedAction<S extends z.ZodType, T>(
  schema: S,
  fn: (input: z.output<S>, user: SessionUser, db: Db) => Promise<T>,
): (input: (z.input<S> & { [ROOM_FIELD]?: number }) | FormData) => Promise<ActionResult<T>> {
  return async (raw) => {
    const session = await sessionRoom();
    if (!session) return { ok: false, error: 'common.errors.unauthorized' };
    if (!sameRoom(raw, session.room.id)) return { ok: false, error: ROOM_SWITCHED };

    const parsed = parseInput(schema, raw);
    if (!parsed.ok) return parsed;
    try {
      return { ok: true, data: await fn(parsed.data, session.user, session.db) };
    } catch (error) {
      return failure(error);
    }
  };
}

/**
 * Builds a server action of the host (rooms and their management): requires a signed-in
 * host and calls `fn(input, host)`.
 */
export function hostAction<S extends z.ZodType, T>(
  schema: S,
  fn: (input: z.output<S>, host: SessionUser) => Promise<T>,
): (input: z.input<S> | FormData) => Promise<ActionResult<T>> {
  return async (raw) => {
    const user = await getCurrentUser();
    if (!user?.isHost) return { ok: false, error: 'common.errors.unauthorized' };

    const parsed = parseInput(schema, raw);
    if (!parsed.ok) return parsed;
    try {
      return { ok: true, data: await fn(parsed.data, user) };
    } catch (error) {
      return failure(error);
    }
  };
}
