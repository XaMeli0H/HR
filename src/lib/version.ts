import { onVercel, type EnvLike } from './hosting';

/**
 * The short number of the commit this deployment was built from, or `null` where nobody
 * names it. Vercel gives every build and function made from a commit its full number; a
 * computer that merely holds the project's variables is not a deployment (see `onVercel`).
 * Shown in small print by the three layouts (sign-in, room, host): after a release the working
 * address must show the commit that was sent.
 */
export function deployedVersion(env: EnvLike = process.env): string | null {
  if (!onVercel(env)) return null;
  const sha = env.VERCEL_GIT_COMMIT_SHA?.trim().toLowerCase() ?? '';
  // Only what looks like a commit number is ever shown: hexadecimal, from the seven characters
  // kept here up to the 64 of a SHA-256 number (Vercel sends the full one, 40 for SHA-1).
  return /^[0-9a-f]{7,64}$/.test(sha) ? sha.slice(0, 7) : null;
}
