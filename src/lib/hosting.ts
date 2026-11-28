/**
 * Where the application runs. Plain values only (no imports): the database, the file
 * storage and the command-line scripts all ask the same question.
 */

export type EnvLike = Readonly<Record<string, string | undefined>>;

/**
 * True in a build or a function on Vercel. Not on a computer that merely downloaded the
 * project's variables (`vercel env pull` writes `VERCEL=1` with `VERCEL_ENV=development`):
 * such a computer must not start working with the hosted database and files by itself.
 */
export function onVercel(env: EnvLike = process.env): boolean {
  return Boolean(env.VERCEL) && env.VERCEL_ENV !== 'development';
}
