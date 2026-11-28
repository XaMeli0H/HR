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

/**
 * `HR_ROOM_NAME`: what this installation is called when there are several side by side
 * (a clean one and a demo one, say). Shown beside the application name so that nobody
 * enters real people into the demo. Undefined when not set.
 */
export function roomName(env: EnvLike = process.env): string | undefined {
  // Letters, digits, spaces and plain punctuation only; kept short: it sits in the menu.
  const name = (env.HR_ROOM_NAME ?? '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N} .,_()\-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
    .trim();
  return name || undefined;
}
