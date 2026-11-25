import { unstable_rethrow } from 'next/navigation';
import type { z } from 'zod';
import { getCurrentUser, type User } from './auth';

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
  console.error(error);
  return { ok: false, error: 'common.errors.unknown' };
}

/**
 * Builds a server action that requires a signed-in user, validates the input
 * (plain object or FormData) with `schema` and calls `fn(input, user)`.
 */
export function authedAction<S extends z.ZodType, T>(
  schema: S,
  fn: (input: z.output<S>, user: User) => Promise<T>,
): (input: z.input<S> | FormData) => Promise<ActionResult<T>> {
  return async (raw) => {
    const user = await getCurrentUser();
    if (!user) return { ok: false, error: 'common.errors.unauthorized' };

    const parsed = parseInput(schema, raw);
    if (!parsed.ok) return parsed;
    try {
      return { ok: true, data: await fn(parsed.data, user) };
    } catch (error) {
      return failure(error);
    }
  };
}
