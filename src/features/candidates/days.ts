const DAY_MS = 86_400_000;

/** Whole days from a timestamp (ms) to `now` (ms), never negative. */
export function daysSince(ms: number, now: number): number {
  return Math.max(0, Math.floor((now - ms) / DAY_MS));
}
